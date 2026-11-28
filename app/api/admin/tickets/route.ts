import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession, hasEventAccess, hasRole, ORGANIZER_ROLES } from '@/lib/auth';
import { paginationMeta, parseCursorPagination, parsePagination } from '@/lib/pagination';
import { apiErrorResponse } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
    try {
        const session = await getSession();
        if (!session) {
            return apiErrorResponse('Authentication required', 401);
        }
        if (!hasRole(session.user.role, ORGANIZER_ROLES)) {
            return apiErrorResponse('Insufficient permissions', 403);
        }

        const { searchParams } = new URL(request.url);
        const eventId = searchParams.get('eventId');
        const paginated = searchParams.has('page') || searchParams.has('pageSize');
        const cursorMode = searchParams.has('cursor');
        const cursorParams = parseCursorPagination(searchParams);
        const { page, pageSize, skip } = parsePagination(searchParams);
        const q = (searchParams.get('q') || '').trim();
        const status = (searchParams.get('status') || '').trim();
        const checkedIn = (searchParams.get('checkedIn') || '').trim();

        if (eventId && !hasEventAccess(session, eventId)) {
            return apiErrorResponse('You do not have access to this event', 403);
        }

        const scope: any = eventId
            ? { eventId }
            : session.user.role === 'ADMIN'
                ? {}
                : { eventId: { in: session.user.assignedEventIds || [] } };

        const where: any = {
            ...scope,
            ...(q ? { OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
                { phone: { contains: q } },
                { id: { contains: q, mode: 'insensitive' } },
            ] } : {}),
            ...(status === 'checked_in' ? { checkedIn: true } : status && status !== 'all' ? { status } : {}),
            ...(checkedIn === 'true' ? { checkedIn: true } : checkedIn === 'false' ? { checkedIn: false } : {}),
        };
        const [tickets, total] = await Promise.all([prisma.ticket.findMany({
            where,
            include: { Event: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            ...(cursorMode ? { take: cursorParams.pageSize + 1, ...(cursorParams.cursor ? { cursor: { id: cursorParams.cursor }, skip: 1 } : {}) } : paginated ? { skip, take: pageSize } : {}),
        }), cursorMode ? Promise.resolve(0) : paginated ? prisma.ticket.count({ where }) : Promise.resolve(0)]);
        const items = cursorMode ? tickets.slice(0, cursorParams.pageSize) : tickets;
        return NextResponse.json(cursorMode ? { items, pagination: { pageSize: cursorParams.pageSize, nextCursor: tickets.length > cursorParams.pageSize ? tickets[cursorParams.pageSize].id : null } } : paginated ? { items, pagination: paginationMeta(page, pageSize, total) } : tickets);
    } catch (error) {
        console.error('Failed to fetch tickets:', error);
        return apiErrorResponse('Failed to fetch tickets', 500);
    }
}

const ticketEdits = z.object({ id: z.string().min(1), name: z.string().trim().min(1).max(200).optional(), email: z.email().max(254).optional(), phone: z.string().max(30).optional() }).strict();
export async function PATCH(request: NextRequest) {
  const session = await getSession();
  if (!session) return apiErrorResponse('Authentication required', 401);
  if (!hasRole(session.user.role, ORGANIZER_ROLES)) return apiErrorResponse('Organizer permission required', 403);
  const parsed = ticketEdits.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiErrorResponse('Only valid attendee contact fields can be edited', 400);
  const { id, ...data } = parsed.data;
  const existing = await prisma.ticket.findUnique({ where: { id } });
  if (!existing || !hasEventAccess(session, existing.eventId)) return apiErrorResponse('Ticket access denied', 403);
  // Ownership/contact changes after payment require the transfer workflow,
  // which rotates the ticket credential and removes the previous account.
  if (existing.status !== 'pending') return apiErrorResponse('Use ticket transfer to change a paid ticket owner', 409);
  const updated = await prisma.ticket.updateMany({ where: { id, status: 'pending' }, data });
  if (!updated.count) return apiErrorResponse('Ticket changed during editing', 409);
  return NextResponse.json(await prisma.ticket.findUnique({ where: { id } }));
}
export async function DELETE(request: NextRequest) {
  const session = await getSession();
  if (!session) return apiErrorResponse('Authentication required', 401);
  if (!hasRole(session.user.role, ORGANIZER_ROLES)) return apiErrorResponse('Organizer permission required', 403);
  const id = request.nextUrl.searchParams.get('id') || '';
  const existing = await prisma.ticket.findUnique({ where: { id } });
  if (!existing || !hasEventAccess(session, existing.eventId)) return apiErrorResponse('Ticket access denied', 403);
  const changed = await prisma.ticket.updateMany({ where: { id, status: 'pending', checkedIn: false }, data: { status: 'cancelled', cancelledAt: new Date(), holdExpiresAt: null } });
  if (!changed.count) return apiErrorResponse('Only pending tickets can be cancelled', 409);
  return NextResponse.json(await prisma.ticket.findUnique({ where: { id } }));
}
