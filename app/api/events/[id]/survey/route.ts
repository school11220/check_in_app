import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorizeTicketAccess } from '@/lib/ticket-access';
import { enforceRateLimit } from '@/lib/rate-limit';

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const event = await prisma.event.findFirst({ where: { id, publicationStatus: 'published' }, select: { id: true } });
  if (!event) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  const survey = await prisma.eventSurvey.findUnique({ where: { eventId: id }, select: { title: true, questions: true, isActive: true } });
  return NextResponse.json(survey?.isActive ? survey : null, { headers: { 'Cache-Control': 'no-store' } });
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const limited = await enforceRateLimit(request, 'survey-submit', { requests: 5, window: '1 m' });
    if (limited) return limited;
    const { id } = await params;
    const body = await request.json();
    if (typeof body.ticketId !== 'string' || !body.answers || typeof body.answers !== 'object' || Array.isArray(body.answers)) return NextResponse.json({ error: 'Invalid survey response' }, { status: 400 });
    const ticket = await prisma.ticket.findUnique({ where: { id: body.ticketId } });
    if (!ticket || ticket.eventId !== id || !['paid', 'partially_refunded'].includes(ticket.status) || !(await authorizeTicketAccess(ticket, body.token)).allowed) return NextResponse.json({ error: 'A valid ticket for this event is required' }, { status: 403 });
    const survey = await prisma.eventSurvey.findUnique({ where: { eventId: id } });
    if (!survey?.isActive || !Array.isArray(survey.questions)) return NextResponse.json({ error: 'Survey is closed' }, { status: 409 });
    const questions = survey.questions as Array<{ id: string; label: string }>;
    if (Object.keys(body.answers).length !== questions.length || questions.some(question => typeof body.answers[question.id] !== 'string' || !body.answers[question.id].trim() || body.answers[question.id].length > 2000)) return NextResponse.json({ error: 'Answer each survey question (maximum 2000 characters)' }, { status: 400 });
    await prisma.surveyResponse.create({ data: { eventId: id, ticketId: ticket.id, answers: body.answers, questionSnapshot: questions } });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return NextResponse.json({ error: 'This ticket already submitted a response' }, { status: 409 });
    return NextResponse.json({ error: 'Survey response was not saved. Please retry.' }, { status: 503 });
  }
}
