import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { lockInventory } from '@/lib/inventory';
import { paymentError } from '@/lib/payment-errors';

export function refundAmountFor(ticket: { amountPaid: number; status: string; checkedIn: boolean; refundPending: boolean }, type: unknown, amount: unknown) {
  if (!['paid', 'partially_refunded'].includes(ticket.status) || ticket.checkedIn || ticket.refundPending) throw paymentError('Ticket cannot be refunded in its current state', 409);
  if (!['full', 'partial'].includes(String(type))) throw paymentError('Invalid refund type');
  const value = type === 'full' ? ticket.amountPaid : amount;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > ticket.amountPaid) throw paymentError('Refund must be a positive integer amount within the remaining captured balance');
  return value;
}
export async function requestRefund(ticketId: string, requestedBy: string, refundType: unknown, amount: unknown, reason: string, key?: string) {
  const found = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (!found) throw paymentError('Ticket not found', 404);
  return prisma.$transaction(async tx => {
    await lockInventory(tx, found.eventId);
    await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
    const ticket = await tx.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    if (key) {
      const previous = await tx.refundRequest.findUnique({ where: { idempotencyKey: key } });
      if (previous) {
        if (previous.ticketId !== ticketId || previous.requestedBy !== requestedBy || previous.refundType !== refundType || previous.reason !== reason || (refundType === 'partial' && previous.amount !== amount)) throw paymentError('Refund key belongs to another request', 409);
        return previous;
      }
    }
    const value = refundAmountFor(ticket, refundType, amount);
    if (!ticket.razorpayPaymentId) throw paymentError('This ticket has no captured provider payment. Use a separately verified manual refund process.', 409);
    const idempotencyKey = key || createHash('sha256').update(`${ticketId}:${ticket.refundedAmount}:${value}`).digest('hex');
    const id = randomUUID();
    const request = await tx.refundRequest.create({ data: { id, idempotencyKey, ticketId, eventId: ticket.eventId, paymentId: ticket.razorpayPaymentId, amount: value, refundType: String(refundType), reason, requestedBy } });
    await tx.ticket.update({ where: { id: ticketId }, data: { refundPending: true } });
    await tx.backgroundJob.create({ data: { id: randomUUID(), type: 'refund.process', payload: { refundRequestId: id }, ticketId, eventId: ticket.eventId, dedupeKey: `refund:${id}`, maxAttempts: 30, priority: 20 } });
    return request;
  });
}

export async function applyProviderRefund(requestId: string, provider: { id: string; payment_id: string; amount: number; currency: string; status: string }) {
  const request = await prisma.refundRequest.findUniqueOrThrow({ where: { id: requestId } });
  if (provider.payment_id !== request.paymentId || provider.amount !== request.amount || provider.currency !== 'INR' || !provider.id) throw paymentError('Provider refund does not match the persisted request', 409);
  return prisma.$transaction(async tx => {
    await lockInventory(tx, request.eventId);
    await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${request.ticketId} FOR UPDATE`;
    const current = await tx.refundRequest.findUniqueOrThrow({ where: { id: requestId } });
    if (current.status === 'succeeded' || current.status === 'failed') return current;
    if (current.providerRefundId && current.providerRefundId !== provider.id) throw paymentError('Provider refund ID changed', 409);
    const status = provider.status === 'processed' ? 'succeeded' : provider.status === 'failed' ? 'failed' : 'pending';
    if (!['processed', 'failed', 'pending'].includes(provider.status)) throw paymentError('Unknown provider refund state', 409);
    if (status === 'succeeded') {
      const ticket = await tx.ticket.findUniqueOrThrow({ where: { id: request.ticketId } });
      if (ticket.razorpayPaymentId !== request.paymentId || ticket.amountPaid < request.amount || !ticket.refundPending) throw paymentError('Ticket refund balance changed', 409);
      const full = ticket.amountPaid === request.amount;
      await tx.ticket.update({ where: { id: ticket.id }, data: { refundPending: false, amountPaid: { decrement: request.amount }, refundedAmount: { increment: request.amount }, status: full ? 'refunded' : 'partially_refunded', ...(full ? { token: null } : {}) } });
      if (full) {
        await tx.event.updateMany({ where: { id: ticket.eventId, soldCount: { gt: 0 } }, data: { soldCount: { decrement: 1 } } });
        if (ticket.ticketTypeId) await tx.ticketType.updateMany({ where: { id: ticket.ticketTypeId, soldCount: { gt: 0 } }, data: { soldCount: { decrement: 1 } } });
      }
      await tx.auditLog.create({ data: { id: `refund-${request.id}`, action: 'REFUND', resource: 'ticket', resourceId: request.ticketId, userId: request.requestedBy, userName: request.requestedBy, userRole: 'REFUND_WORKER', details: { amount: request.amount, providerRefundId: provider.id, refundRequestId: request.id } } });
    } else if (status === 'failed') await tx.ticket.update({ where: { id: request.ticketId }, data: { refundPending: false } });
    return tx.refundRequest.update({ where: { id: requestId }, data: { providerRefundId: provider.id, status, lastError: status === 'failed' ? 'Provider refund failed' : null } });
  });
}

export async function processRefund(requestId: string) {
  const request = await prisma.refundRequest.findUniqueOrThrow({ where: { id: requestId } });
  if (['succeeded', 'failed'].includes(request.status)) return;
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) throw new Error('Refund provider is not configured');
  const headers = { Authorization: `Basic ${Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64')}`, 'Content-Type': 'application/json', 'X-Refund-Idempotency': request.idempotencyKey };
  const url = request.providerRefundId
    ? `https://api.razorpay.com/v1/payments/${encodeURIComponent(request.paymentId)}/refunds/${encodeURIComponent(request.providerRefundId)}`
    : `https://api.razorpay.com/v1/payments/${encodeURIComponent(request.paymentId)}/refund`;
  await prisma.refundRequest.update({ where: { id: requestId }, data: { status: 'pending' } });
  const response = await fetch(url, { method: request.providerRefundId ? 'GET' : 'POST', headers, ...(request.providerRefundId ? {} : { body: JSON.stringify({ amount: request.amount, speed: 'normal', receipt: request.id, notes: { refundRequestId: request.id, ticketId: request.ticketId, reason: request.reason } }) }), signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    // Ambiguous provider/network errors retain the pending reservation. Retry the
    // identical body and idempotency key rather than issuing another refund.
    await prisma.refundRequest.update({ where: { id: requestId }, data: { lastError: `Provider HTTP ${response.status}` } });
    throw new Error(`Refund provider returned ${response.status}`);
  }
  const provider = await response.json();
  const result = await applyProviderRefund(requestId, provider);
  if (result.status === 'pending') throw new Error('Refund is pending at the provider; reconciliation will retry');
}
