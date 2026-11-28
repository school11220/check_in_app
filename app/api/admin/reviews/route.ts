import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getSession, hasEventAccess, hasRole, ORGANIZER_ROLES } from '@/lib/auth';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (!hasRole(session.user.role, ORGANIZER_ROLES)) return NextResponse.json({ error: 'Organizer permission required' }, { status: 403 });
  const reviews = await prisma.review.findMany({ where: session.user.role === 'ADMIN' ? {} : { eventId: { in: session.user.assignedEventIds } }, take: 500, orderBy: { createdAt: 'desc' } });
  return NextResponse.json(reviews, { headers: { 'Cache-Control': 'no-store' } });
}
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (!hasRole(session.user.role, ORGANIZER_ROLES)) return NextResponse.json({ error: 'Organizer permission required' }, { status: 403 });
  const body = z.object({ id: z.string().min(1), action: z.enum(['approve', 'hide', 'delete']) }).strict().safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid moderation action' }, { status: 400 });
  const review = await prisma.review.findUnique({ where: { id: body.data.id } });
  if (!review || !hasEventAccess(session, review.eventId)) return NextResponse.json({ error: 'Review access denied' }, { status: 403 });
  if (body.data.action === 'delete') await prisma.review.delete({ where: { id: review.id } });
  else await prisma.review.update({ where: { id: review.id }, data: { approved: body.data.action === 'approve' } });
  return NextResponse.json({ success: true });
}
