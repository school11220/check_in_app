import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { enforceRateLimit } from '@/lib/rate-limit';

const entry = z.object({ name: z.string().trim().min(1).max(200), email: z.email().max(254).transform(value => value.trim().toLowerCase()) }).strict();
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const limited = await enforceRateLimit(request, 'waitlist-join', { requests: 3, window: '1 m' });
  if (limited) return limited;
  const body = entry.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Enter a name and valid email address' }, { status: 400 });
  const { id } = await params;
  const event = await prisma.event.findFirst({ where: { id, publicationStatus: 'published' }, select: { id: true } });
  if (!event) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  await prisma.waitlistEntry.upsert({ where: { eventId_email: { eventId: id, email: body.data.email } }, create: { eventId: id, ...body.data }, update: {} });
  return NextResponse.json({ success: true, message: 'Your waitlist request has been recorded. This does not reserve a ticket.' }, { status: 202 });
}
