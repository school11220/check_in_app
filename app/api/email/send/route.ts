import { dispatchJobs } from '@/lib/job-dispatch';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getSession, hasEventAccess, hasRole, ORGANIZER_ROLES } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { enforceRateLimit } from '@/lib/rate-limit';
import { queueTicketDelivery } from '@/lib/ticket-delivery';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (!hasRole(session.user.role, ORGANIZER_ROLES)) return NextResponse.json({ error: 'Organizer permission required' }, { status: 403 });
  const limited = await enforceRateLimit(request, 'email-send', { requests: 10, window: '1 m' }, session.user.id); if (limited) return limited;
  const body = await request.json();
  if (typeof body.ticketId !== 'string') return NextResponse.json({ error: 'Ticket ID required' }, { status: 400 });
  const ticket = await prisma.ticket.findUnique({ where: { id: body.ticketId } });
  if (!ticket || !hasEventAccess(session, ticket.eventId)) return NextResponse.json({ error: 'Ticket access denied' }, { status: 403 });
  if (!ticket.email || !['paid', 'partially_refunded'].includes(ticket.status)) return NextResponse.json({ error: 'A paid ticket with an email is required' }, { status: 409 });
  await prisma.$transaction(tx => queueTicketDelivery(tx, ticket.id, ticket.eventId, `staff-resend:${randomUUID()}`));
    dispatchJobs();
  return NextResponse.json({ success: true, deliveryQueued: true, message: 'Delivery queued using the stored ticket details' }, { status: 202 });
}
