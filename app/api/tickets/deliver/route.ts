import { dispatchJobs } from '@/lib/job-dispatch';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { authorizeTicketAccess } from '@/lib/ticket-access';
import { enforceRateLimit } from '@/lib/rate-limit';
import { queueTicketDelivery } from '@/lib/ticket-delivery';

export async function POST(request: NextRequest) {
  try {
    const { ticketId, token, sendEmail = true, sendSMS = true } = await request.json();
    if (typeof ticketId !== 'string' || typeof sendEmail !== 'boolean' || typeof sendSMS !== 'boolean') return NextResponse.json({ error: 'Invalid delivery request' }, { status: 400 });
    const limited = await enforceRateLimit(request, 'ticket-deliver', { requests: 3, window: '1 m' }, ticketId); if (limited) return limited;
    const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket || !(await authorizeTicketAccess(ticket, token)).allowed) return NextResponse.json({ error: 'Ticket access required' }, { status: 401 });
    if (!['paid', 'partially_refunded'].includes(ticket.status)) return NextResponse.json({ error: 'Only paid tickets can be delivered' }, { status: 409 });
    const channels = [...(sendEmail && ticket.email ? ['email' as const] : []), ...(sendSMS && ticket.phone ? ['sms' as const] : [])];
    if (!channels.length) return NextResponse.json({ error: 'No deliverable contact details' }, { status: 400 });
    const key = randomUUID();
    await prisma.$transaction(async tx => { for (const channel of channels) await queueTicketDelivery(tx, ticketId, ticket.eventId, `resend:${key}:${channel}`, channel); });
    dispatchJobs();
    return NextResponse.json({ success: true, deliveryQueued: true, message: 'Ticket delivery queued. Failed attempts will retry.' }, { status: 202 });
  } catch { return NextResponse.json({ error: 'Delivery was not queued. Please retry.' }, { status: 503 }); }
}
