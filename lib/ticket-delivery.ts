import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { sendTicketEmail } from '@/lib/ticket-email';
import { sendTicketConfirmationSMS } from '@/lib/sms';
import { EVENT_SELECT } from '@/lib/event-select';

export async function queueTicketDelivery(tx: Prisma.TransactionClient, ticketId: string, eventId: string, dedupeKey: string, channel: 'email' | 'sms' = 'email') {
  return tx.backgroundJob.upsert({ where: { dedupeKey }, create: { id: randomUUID(), type: 'ticket.deliver', payload: { ticketId, channel }, ticketId, eventId, dedupeKey, priority: 5 }, update: {} });
}
export async function deliverTicket(ticketId: string, channel: 'email' | 'sms' = 'email') {
  // Read current owner/token, never stale details supplied by the browser/job.
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId }, include: { Event: { select: EVENT_SELECT } } });
  if (!ticket || !['paid', 'partially_refunded'].includes(ticket.status)) return;
  if (!(channel === 'sms' ? ticket.phone : ticket.email) || !ticket.token) throw new Error('Ticket has no deliverable email or credential');
  const result = channel === 'sms' ? await sendTicketConfirmationSMS({ phone: ticket.phone!, attendeeName: ticket.name, eventName: ticket.Event.name, eventDate: ticket.Event.date.toISOString(), ticketId }) : await sendTicketEmail({
    to: ticket.email!, ticketId, token: ticket.token, attendeeName: ticket.name,
    eventName: ticket.Event.name, eventDate: ticket.Event.date.toISOString(), venue: ticket.Event.venue || 'TBA',
    amountPaid: ticket.amountPaid, transactionId: ticket.razorpayPaymentId || 'N/A', orderId: ticket.razorpayOrderId || 'N/A',
  });
  await prisma.ticketDeliveryLog.create({ data: { ticketId, channel, recipient: channel === 'sms' ? ticket.phone : ticket.email, success: !!result.success, error: result.success ? null : 'Delivery service did not accept the message' } });
  if (!result.success) throw new Error('Delivery service did not accept the ticket; delivery will retry');
  await prisma.ticket.update({ where: { id: ticketId }, data: { lastDeliveredAt: new Date(), deliveryCount: { increment: 1 } } });
}

export async function queuePurchaseReceipt(tx: Prisma.TransactionClient, orderId: string, buyerTicketId: string, tickets: Array<{ id: string; email: string | null; token: string | null; eventId: string }>) {
  const buyer = tickets.find(ticket => ticket.id === buyerTicketId);
  if (!buyer?.email) return;
  const { createHash } = await import('node:crypto');
  const snapshots = tickets.filter(ticket => ticket.token).map(ticket => ({ id: ticket.id, tokenHash: createHash('sha256').update(ticket.token!).digest('hex') }));
  const dedupeKey = `purchase-receipt:${orderId}`;
  await tx.backgroundJob.upsert({ where: { dedupeKey }, create: { id: randomUUID(), type: 'purchase.receipt', payload: { orderId, buyerEmail: buyer.email, tickets: snapshots }, eventId: buyer.eventId, dedupeKey, priority: 5 }, update: {} });
}
export async function deliverPurchaseReceipt(payload: { orderId: string; buyerEmail: string; tickets: Array<{ id: string; tokenHash: string }> }) {
  const { createHash } = await import('node:crypto');
  const { sendTransactionalEmail } = await import('@/lib/email');
  const { escapeHtml } = await import('@/lib/sanitize-html');
  const tickets = await prisma.ticket.findMany({ where: { razorpayOrderId: payload.orderId, status: { in: ['paid', 'partially_refunded'] } }, include: { Event: { select: { name: true } } } });
  // A transfer revokes the original buyer's old credential. Never replace it in
  // a delayed receipt with the new owner's credential.
  const safe = tickets.filter(ticket => ticket.token && payload.tickets.some(snapshot => snapshot.id === ticket.id && snapshot.tokenHash === createHash('sha256').update(ticket.token!).digest('hex')));
  if (!safe.length) return;
  const base = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';
  const links = safe.map(ticket => ({ name: ticket.name, url: `${base}/ticket/${encodeURIComponent(ticket.id)}?token=${encodeURIComponent(ticket.token!)}` }));
  const result = await sendTransactionalEmail({ to: payload.buyerEmail, subject: `Your order confirmation - ${tickets[0].Event.name}`, htmlContent: `<h1>Your tickets</h1><p>Keep these private access links secure.</p><ul>${links.map(link => `<li>${escapeHtml(link.name)}: <a href="${escapeHtml(link.url)}">View ticket</a></li>`).join('')}</ul>`, textContent: links.map(link => `${link.name}: ${link.url}`).join('\n') });
  if (!result.success) throw new Error('Order confirmation was not accepted by the mail service');
}
