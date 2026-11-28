import { dispatchJobs } from '@/lib/job-dispatch';
import { NextRequest, NextResponse } from 'next/server';
import { getSession, hasEventAccess, hasRole, ORGANIZER_ROLES } from '@/lib/auth';
import { enforceRateLimit } from '@/lib/rate-limit';
import { prisma } from '@/lib/prisma';
import { requestRefund } from '@/lib/refunds';

async function authorize(ticketId: string) {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  if (!hasRole(session.user.role, ORGANIZER_ROLES)) return { error: NextResponse.json({ error: 'Organizer permission required' }, { status: 403 }) };
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId }, select: { eventId: true } });
  if (!ticket || !hasEventAccess(session, ticket.eventId)) return { error: NextResponse.json({ error: 'Ticket not found or access denied' }, { status: 403 }) };
  return { session };
}
export async function GET(request: NextRequest) {
  const ticketId = request.nextUrl.searchParams.get('ticketId') || '';
  const access = await authorize(ticketId);
  if (access.error) return access.error;
  const requests = await prisma.refundRequest.findMany({ where: { ticketId }, orderBy: { createdAt: 'desc' }, select: { id: true, amount: true, status: true, providerRefundId: true, createdAt: true, lastError: true } });
  return NextResponse.json(requests, { headers: { 'Cache-Control': 'no-store' } });
}
export async function POST(request: NextRequest) {
  try {
    // Authorize the staff session before parsing input or touching ticket data.
    const session = await getSession();
    if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    if (!hasRole(session.user.role, ORGANIZER_ROLES)) return NextResponse.json({ error: 'Organizer permission required' }, { status: 403 });
    const limited = await enforceRateLimit(request, 'refund-request', { requests: 5, window: '1 m' }, session.user.id);
    if (limited) return limited;
    const { ticketId, reason = '', refundType = 'full', refundAmount } = await request.json();
    if (typeof ticketId !== 'string' || !ticketId || typeof reason !== 'string' || reason.length > 1000) return NextResponse.json({ error: 'Invalid refund request' }, { status: 400 });
    const access = await authorize(ticketId);
    if (access.error) return access.error;
    const key = request.headers.get('Idempotency-Key') || undefined;
    if (key && !/^[A-Za-z0-9_-]{10,100}$/.test(key)) return NextResponse.json({ error: 'Invalid refund key' }, { status: 400 });
    const refund = await requestRefund(ticketId, session.user.id, refundType, refundAmount, reason, key);
    if (refund.status === 'failed') return NextResponse.json({ status: 'failed', error: 'Provider refund failed. No ticket balance was changed.' }, { status: 409 });
    dispatchJobs();
    return NextResponse.json({ success: true, refundRequestId: refund.id, status: refund.status, amount: refund.amount, message: refund.status === 'succeeded' ? 'Refund confirmed by provider' : 'Refund requested. Awaiting provider confirmation.' }, { status: refund.status === 'succeeded' ? 200 : 202 });
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 503;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Refund persistence unavailable' }, { status });
  }
}
