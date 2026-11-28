import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getSession, hasEventAccess, hasRole, ORGANIZER_ROLES } from '@/lib/auth';

async function access(eventId: string) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (!hasRole(session.user.role, ORGANIZER_ROLES) || !hasEventAccess(session, eventId)) return NextResponse.json({ error: 'Event permission required' }, { status: 403 });
  if (!await prisma.event.findUnique({ where: { id: eventId }, select: { id: true } })) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
}
export async function GET(request: NextRequest) {
  const eventId = request.nextUrl.searchParams.get('eventId') || '';
  const denied = await access(eventId); if (denied) return denied;
  const [waitlist, survey, responses] = await Promise.all([
    prisma.waitlistEntry.findMany({ where: { eventId }, orderBy: { createdAt: 'asc' }, take: 500 }),
    prisma.eventSurvey.findUnique({ where: { eventId } }),
    prisma.surveyResponse.findMany({ where: { eventId }, orderBy: { createdAt: 'desc' }, take: 500, select: { id: true, answers: true, questionSnapshot: true, createdAt: true } }),
  ]);
  return NextResponse.json({ waitlist, survey, responses }, { headers: { 'Cache-Control': 'no-store' } });
}
const update = z.discriminatedUnion('action', [
  z.object({ action: z.literal('survey'), eventId: z.string().min(1), title: z.string().trim().min(1).max(200), isActive: z.boolean(), questions: z.array(z.object({ id: z.string().regex(/^q[0-9]+$/), label: z.string().trim().min(1).max(300) })).min(1).max(20) }),
  z.object({ action: z.literal('waitlist'), eventId: z.string().min(1), id: z.string().uuid(), status: z.enum(['waiting', 'contacted', 'removed']) }),
]);
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  const parsed = update.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid engagement settings' }, { status: 400 });
  const body = parsed.data;
  const denied = await access(body.eventId); if (denied) return denied;
  if (body.action === 'survey') {
    if (new Set(body.questions.map(q => q.id)).size !== body.questions.length) return NextResponse.json({ error: 'Question IDs must be unique' }, { status: 400 });
    const { action: _, ...data } = body;
    await prisma.eventSurvey.upsert({ where: { eventId: body.eventId }, create: data, update: data });
  } else {
    const result = await prisma.waitlistEntry.updateMany({ where: { id: body.id, eventId: body.eventId }, data: { status: body.status } });
    if (!result.count) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
