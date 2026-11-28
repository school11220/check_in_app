import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { respond, parseBody } from '@/lib/api-helpers';
import { enforceRateLimit } from '@/lib/rate-limit';
import { reviewBody } from '@/lib/api-helpers/schemas';

export const dynamic = 'force-dynamic';

export const GET = respond(
    async (request: NextRequest) => {
        const url = new URL(request.url);
        const eventId = url.searchParams.get('eventId');
        const reviews = await prisma.review.findMany({
            where: { approved: true, Event: { publicationStatus: 'published' }, ...(eventId ? { eventId } : {}) },
            orderBy: { createdAt: 'desc' },
        });
        return NextResponse.json(reviews);
    },
    { public: true },
);

export const POST = respond(
    async (request: NextRequest) => {
        const limited = await enforceRateLimit(request, 'review-submit', { requests: 3, window: '1 m' });
        if (limited) return limited;
        const data = await parseBody(request, reviewBody);
        const event = await prisma.event.findFirst({ where: { id: data.eventId, publicationStatus: 'published' }, select: { id: true } });
        if (!event) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
        const review = await prisma.review.create({
            data: {
                id: crypto.randomUUID(),
                Event: { connect: { id: data.eventId } },
                userName: data.name,
                rating: data.rating,
                comment: data.comment,
            },
        });
        return NextResponse.json({ ...review, message: 'Review submitted for moderation' }, { status: 202 });
    },
    { public: true },
);
