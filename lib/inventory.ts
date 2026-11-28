import type { Prisma } from '@prisma/client';
import { paymentError } from '@/lib/payment-errors';

export const HOLD_MS = 15 * 60 * 1000;
export function assertSalesOpen(event: { publicationStatus: string; isActive: boolean; registrationDeadline?: string | null }, settings: unknown, now = new Date()) {
  if (event.publicationStatus !== 'published') throw paymentError('Event is not publicly available', 404);
  if (!event.isActive || (settings as { globalSalesPaused?: boolean } | null)?.globalSalesPaused) throw paymentError('Ticket sales are paused', 403);
  if (event.registrationDeadline) {
    const deadline = new Date(event.registrationDeadline);
    if (!Number.isFinite(deadline.getTime()) || now > deadline) throw paymentError('Registration has closed', 409);
  }
}
export async function lockInventory(tx: Prisma.TransactionClient, eventId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} FOR UPDATE`;
}
export async function availableInventory(tx: Prisma.TransactionClient, eventId: string, capacity: number, excludeTicketIds: string[] = [], ticketTypeId?: string | null) {
  const scope = { eventId, ...(ticketTypeId ? { ticketTypeId } : {}) };
  const paid = await tx.ticket.count({ where: { ...scope, status: { in: ['paid', 'partially_refunded'] } } });
  const held = await tx.ticket.count({ where: { ...scope, status: 'pending', holdExpiresAt: { gt: new Date() }, id: { notIn: excludeTicketIds } } });
  return capacity - paid - held;
}

export async function assertCapacity(tx: Prisma.TransactionClient, eventId: string, capacity: unknown, ticketTypeId?: string) {
  if (typeof capacity !== 'number' || !Number.isSafeInteger(capacity) || capacity < 1) throw paymentError('Capacity must be a positive whole number');
  if (await availableInventory(tx, eventId, capacity, [], ticketTypeId) < 0) throw paymentError('Capacity cannot be below sold tickets and active reservations', 409);
}
