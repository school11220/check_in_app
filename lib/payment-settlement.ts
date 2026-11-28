import { prisma } from '@/lib/prisma';
import { generateTransferToken } from '@/lib/ticket-security';
import { EVENT_SELECT, EVENT_WITH_PRICING_SELECT } from '@/lib/event-select';

export function paymentError(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
}

type GatewayPayment = { id: string; order_id?: string; status: string; captured?: boolean; amount: number | string; currency: string };
type GatewayOrder = { id: string; status: string; amount: number | string; amount_paid: number | string; amount_due: number | string; currency: string };

export function validateCapturedPayment(payment: GatewayPayment, order: GatewayOrder) {
  const amount = Number(payment.amount);
  if (!payment.id || !payment.order_id || payment.order_id !== order.id) throw paymentError('Payment does not belong to this order');
  if (payment.status !== 'captured' || payment.captured === false || order.status !== 'paid') throw paymentError('Payment capture is not complete', 409);
  if (payment.currency !== 'INR' || order.currency !== 'INR') throw paymentError('Payment currency does not match this order');
  if (!Number.isSafeInteger(amount) || amount <= 0 || Number(order.amount) !== amount || Number(order.amount_paid) !== amount || Number(order.amount_due) !== 0) throw paymentError('Payment amount does not match the gateway order');
  return amount;
}

export function quotedTicketAmount(ticket: { grossAmount: number; discountAmount: number }) {
  if (!Number.isSafeInteger(ticket.grossAmount) || ticket.grossAmount <= 0 || !Number.isSafeInteger(ticket.discountAmount) || ticket.discountAmount < 0 || ticket.discountAmount > ticket.grossAmount) throw paymentError('This order has no valid stored price quote', 409);
  return ticket.grossAmount - ticket.discountAmount;
}

// Browser confirmation and verified webhooks use exactly the same settlement.
export async function settleCapturedPayment(payment: GatewayPayment, order: GatewayOrder, requestedTicketId?: string) {
  const amount = validateCapturedPayment(payment, order);
  return prisma.$transaction(async tx => {
    // Serialize replays across instances and lock tickets against order replacement.
    await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(hashtext(${`payment:${payment.id}`}))`;
    await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(hashtext(${`order:${order.id}`}))`;
    await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "razorpayOrderId" = ${order.id} ORDER BY "id" FOR UPDATE`;
    const tickets = await tx.ticket.findMany({ where: { razorpayOrderId: order.id }, include: { Event: { select: EVENT_WITH_PRICING_SELECT }, TicketType: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (!tickets.length) throw paymentError('Order not found', 404);
    if (requestedTicketId && !tickets.some(ticket => ticket.id === requestedTicketId)) throw paymentError('Order does not match ticket');
    if (tickets.some(ticket => ticket.eventId !== tickets[0].eventId)) throw paymentError('Order contains tickets from different events');
    if (tickets.reduce((sum, ticket) => sum + quotedTicketAmount(ticket), 0) !== amount) throw paymentError('Payment amount does not match the stored quote');
    if (tickets.some(ticket => !['pending', 'paid', 'partially_refunded'].includes(ticket.status))) throw paymentError('Order contains a cancelled or refunded ticket', 409);
    if (tickets.some(ticket => ticket.razorpayPaymentId && ticket.razorpayPaymentId !== payment.id)) throw paymentError('Order was already settled with another payment', 409);
    const receipt = await tx.paymentSettlement.findFirst({ where: { OR: [{ paymentId: payment.id }, { orderId: order.id }] } });
    if (receipt && (receipt.paymentId !== payment.id || receipt.orderId !== order.id || receipt.amount !== amount || receipt.currency !== 'INR')) throw paymentError('Payment was already used for another purchase', 409);
    if (!receipt) await tx.paymentSettlement.create({ data: { paymentId: payment.id, orderId: order.id, amount, currency: 'INR' } });
    const paidNow = tickets.filter(ticket => ticket.status === 'pending');
    for (const ticket of paidNow) {
      const changed = await tx.ticket.updateMany({ where: { id: ticket.id, status: 'pending', razorpayOrderId: order.id, grossAmount: ticket.grossAmount, discountAmount: ticket.discountAmount }, data: { status: 'paid', razorpayPaymentId: payment.id, amountPaid: quotedTicketAmount(ticket), refundedAmount: 0, paymentMethod: 'razorpay', token: ticket.token || generateTransferToken(ticket.id) } });
      if (changed.count !== 1) throw paymentError('Ticket changed during payment confirmation', 409);
    }
    if (paidNow.length) {
      const event = await tx.event.findUnique({ where: { id: tickets[0].eventId }, select: { capacity: true } });
      if (!event) throw paymentError('Event not found', 404);
      const changed = await tx.event.updateMany({ where: { id: tickets[0].eventId, soldCount: { lte: event.capacity - paidNow.length } }, data: { soldCount: { increment: paidNow.length } } });
      if (changed.count !== 1) throw paymentError('Not enough tickets remain', 409);
      const types = new Map<string, number>();
      for (const ticket of paidNow) if (ticket.ticketTypeId) types.set(ticket.ticketTypeId, (types.get(ticket.ticketTypeId) || 0) + 1);
      for (const [id, quantity] of types) {
        const type = await tx.ticketType.findUnique({ where: { id }, select: { capacity: true } });
        if (!type || (await tx.ticketType.updateMany({ where: { id, soldCount: { lte: type.capacity - quantity } }, data: { soldCount: { increment: quantity } } })).count !== 1) throw paymentError('Not enough tickets of this type remain', 409);
      }
      const promos = new Map<string, typeof paidNow>();
      for (const ticket of paidNow) if (ticket.promoCodeId) promos.set(ticket.promoCodeId, [...(promos.get(ticket.promoCodeId) || []), ticket]);
      for (const [code, purchases] of promos) {
        const promo = await tx.promoCodeRecord.findUnique({ where: { code } });
        if (!promo || (await tx.promoCodeRecord.updateMany({ where: { code, usedCount: { lte: promo.maxUses - purchases.length } }, data: { usedCount: { increment: purchases.length } } })).count !== 1) throw paymentError('Promotion usage limit reached', 409);
        await tx.promoUsage.createMany({ data: purchases.map(ticket => ({ promoCode: code, ticketId: ticket.id, userId: ticket.email || ticket.userId || null, eventId: ticket.eventId, discount: ticket.discountAmount })) });
      }
    }
    const updatedTickets = await tx.ticket.findMany({ where: { razorpayOrderId: order.id }, include: { Event: { select: EVENT_SELECT } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return { updatedTickets, paidNowCount: paidNow.length };
  }, { timeout: 15000 });
}
