import { auth } from '@clerk/nextjs/server';
import { getAppUser } from '@/lib/app-user';

export const ADMIN_ROLES = ['ADMIN'] as const;
export const ORGANIZER_ROLES = ['ADMIN', 'ORGANIZER', 'ORGANISER'] as const;
export const CHECKIN_ROLES = ['ADMIN', 'ORGANIZER', 'ORGANISER', 'SCANNER'] as const;

// Updated to use Clerk authentication
export async function getSession() {
    try {
        const { userId, orgId } = await auth();
        if (!userId) return null;

        const user = await getAppUser(userId);
        if (user.role === 'UNAUTHORIZED') return null;
        return { user: { ...user, organizationId: orgId || null } };
    } catch (error) {
        console.error('getSession error:', error);
        return null;
    }
}

export function hasRole(role: string | undefined, allowedRoles: readonly string[]) {
    return !!role && allowedRoles.includes(role);
}

export function hasEventAccess(
    session: Awaited<ReturnType<typeof getSession>>,
    eventId: string
) {
    if (!session) return false;
    if (session.user.role === 'ADMIN') return true;

    if (session.user.role === 'ORGANIZER' || session.user.role === 'SCANNER') {
        return (session.user.assignedEventIds || []).includes(eventId);
    }

    return false;
}
