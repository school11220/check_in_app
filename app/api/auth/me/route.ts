import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getAppUser } from '@/lib/app-user';

export async function GET(request: NextRequest) {
    try {
        const { userId, orgId } = await auth();

        if (!userId) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const rateLimited = await enforceRateLimit(request, 'auth-me', { requests: 60, window: '1 m' }, userId);
        if (rateLimited) return rateLimited;

        const user = await getAppUser(userId);
        if (user.role === 'UNAUTHORIZED') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        return NextResponse.json({ ...user, organizationId: orgId || null });
    } catch (error) {
        console.error('Auth check failed:', error);
        return NextResponse.json({ error: 'Internal error' }, { status: 500 });
    }
}
