import { createHash, randomUUID } from 'node:crypto';
import Razorpay from 'razorpay';
import { prisma } from '@/lib/prisma';
import { lockInventory, availableInventory, assertSalesOpen, HOLD_MS } from '@/lib/inventory';
import { paymentError } from '@/lib/payment-errors';
import { allocatePaidAmount } from '@/lib/pricing';
import type { CheckoutIntent } from '@prisma/client';

function gateway() {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) throw paymentError('Gateway is not configured', 503);
  return new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
}
async function attach(intent: CheckoutIntent, order: { id: string; amount: number | string; currency: string; receipt?: string }) {
  if (Number(order.amount) !== intent.amount || order.currency !== 'INR' || order.receipt !== intent.id) throw paymentError('Gateway order differs from persisted checkout intent', 409);
  await prisma.$transaction(async tx => {
    await lockInventory(tx, intent.eventId);
    const current = await tx.checkoutIntent.findUniqueOrThrow({ where: { id: intent.id } });
    if (current.providerOrderId) {
      if (current.providerOrderId !== order.id) throw paymentError('Checkout already belongs to another gateway order', 409);
      return;
    }
    for (const id of intent.ticketIds) {
      const changed = await tx.ticket.updateMany({ where: { id, eventId: intent.eventId, status: 'pending', razorpayOrderId: null }, data: { razorpayOrderId: order.id } });
      if (changed.count !== 1) throw paymentError('Checkout ticket changed before the order could be attached', 409);
    }
    await tx.checkoutIntent.update({ where: { id: intent.id }, data: { state: 'created', providerOrderId: order.id, lastError: null } });
  });
  return order;
}
export async function reconcileCheckout(intentId: string, client = gateway()) {
  const intent = await prisma.checkoutIntent.findUniqueOrThrow({ where: { id: intentId } });
  if (intent.providerOrderId) return client.orders.fetch(intent.providerOrderId);
  const orders = await client.orders.all({ receipt: intent.id, count: 2 });
  if (orders.items.length !== 1) throw paymentError('Checkout is awaiting gateway reconciliation. Retry shortly; do not submit another payment.', 409);
  return attach(intent, orders.items[0]);
}
export async function createCheckoutOrder(ticketIds: string[], eventId: string, unitPrice: number, discountAmount: number, promoCode: string | null, client = gateway()) {
  const ticketKey = createHash('sha256').update([...ticketIds].sort().join('\n')).digest('hex');
  const prepared = await prisma.$transaction(async tx => {
    await lockInventory(tx, eventId);
    const previous = await tx.checkoutIntent.findUnique({ where: { ticketKey } });
    if (previous) return { intent: previous, isNew: false };
    const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
    const config = await tx.siteConfig.findUnique({ where: { id: 'default' } });
    assertSalesOpen(event, config?.settings);
    const tickets = await tx.ticket.findMany({ where: { id: { in: ticketIds } } });
    if (tickets.length !== ticketIds.length || tickets.some(ticket => ticket.eventId !== eventId || ticket.status !== 'pending' || ticket.razorpayOrderId || (ticket.holdExpiresAt && ticket.holdExpiresAt <= new Date()))) throw paymentError('Reservation changed or expired', 409);
    if (await availableInventory(tx, eventId, event.capacity, ticketIds) < tickets.length) throw paymentError('Not enough unreserved inventory', 409);
    const typeId = tickets[0].ticketTypeId;
    if (typeId) {
      const type = await tx.ticketType.findUniqueOrThrow({ where: { id: typeId } });
      if (!type.active || (type.salesStart && type.salesStart > new Date()) || (type.salesEnd && type.salesEnd < new Date()) || await availableInventory(tx, eventId, type.capacity, ticketIds, typeId) < tickets.length) throw paymentError('Ticket type is no longer available', 409);
    }
    const id = randomUUID();
    const intent = await tx.checkoutIntent.create({ data: { id, ticketKey, eventId, ticketIds, amount: unitPrice * tickets.length - discountAmount, notes: { ticketId: ticketIds[0], eventId, quantity: tickets.length, promoCode: promoCode || '' } } });
    for (const [index, id] of ticketIds.entries()) await tx.ticket.update({ where: { id }, data: { grossAmount: unitPrice, discountAmount: allocatePaidAmount(discountAmount, ticketIds.length, index), promoCodeId: promoCode, holdExpiresAt: tickets.find(t => t.id === id)?.holdExpiresAt || new Date(Date.now() + HOLD_MS) } });
    await tx.backgroundJob.create({ data: { id: randomUUID(), type: 'checkout.reconcile', eventId, payload: { intentId: id }, dedupeKey: `checkout:${id}`, nextAttemptAt: new Date(Date.now() + 30000), maxAttempts: 10 } });
    return { intent, isNew: true };
  });
  if (!prepared.isNew) return reconcileCheckout(prepared.intent.id, client);
  try {
    const order = await client.orders.create({ amount: prepared.intent.amount, currency: 'INR', receipt: prepared.intent.id, notes: prepared.intent.notes as Record<string, string> });
    return await attach(prepared.intent, order);
  } catch (error) {
    await prisma.checkoutIntent.update({ where: { id: prepared.intent.id }, data: { state: 'reconciling', lastError: 'Gateway creation or local attachment did not complete; reconciliation is queued' } });
    throw error;
  }
}
