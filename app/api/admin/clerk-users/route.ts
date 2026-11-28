import { enforceRateLimit } from '@/lib/rate-limit';
import { NextResponse } from 'next/server';
import { clerkClient } from '@clerk/nextjs/server';
import { getCurrentClerkRole, normalizeLegacyRole } from '@/lib/clerk-roles';
import { paginationMeta, parsePagination } from '@/lib/pagination';
import { upsertUserFromClerk } from '@/lib/user-sync';
import { resolveAppAccess } from '@/lib/app-access';
import { prisma } from '@/lib/prisma';

// POST: Create a new user in Clerk with role
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
    try {
        const { userId, role: currentRole } = await getCurrentClerkRole();
        if (!userId) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const client = await clerkClient();
        if (currentRole !== 'ADMIN') {
            return NextResponse.json({ error: 'Only admins can create users' }, { status: 403 });
        }

        const limited = await enforceRateLimit(request, 'staff-invitation', { requests: 10, window: '1 m' }, userId);
        if (limited) return limited;
        const body = await request.json();
        const { email, name, role, assignedEventIds } = body;
        const expiresInDays = Math.min(30, Math.max(1, Number(body.expiresInDays || 7)));

        if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof role !== 'string' || (assignedEventIds != null && (!Array.isArray(assignedEventIds) || assignedEventIds.length > 100 || assignedEventIds.some((id: unknown) => typeof id !== 'string' || id.length > 200)))) {
            return NextResponse.json({ error: 'Email and role are required' }, { status: 400 });
        }
        const appRole = normalizeLegacyRole(role);
        if (appRole === 'UNAUTHORIZED' && role !== 'UNAUTHORIZED') {
            return NextResponse.json({ error: 'Invalid role' }, { status: 400 });
        }

        // Check if user already exists in Clerk
        const existingUsers = await client.users.getUserList({ emailAddress: [email] });

        if (existingUsers.data.length > 0) {
            let updatedUser = await client.users.updateUserMetadata(existingUsers.data[0].id, {
                publicMetadata: { ...existingUsers.data[0].publicMetadata, role: appRole, assignedEventIds: assignedEventIds || [] }
            });
            if (typeof name === 'string' && name.trim()) {
                const [firstName, ...lastName] = name.trim().split(/\s+/);
                updatedUser = await client.users.updateUser(updatedUser.id, { firstName, lastName: lastName.join(' ') });
            }
            // Keep the local mirror current without waiting for webhook delivery.
            await upsertUserFromClerk(updatedUser);
            return NextResponse.json({
                success: true,
                message: 'User role updated',
                userId: existingUsers.data[0].id
            });
        }

        const redirectUrl = `${new URL(request.url).origin}/login`;
        const invitation = await client.invitations.createInvitation({
            emailAddress: email,
            redirectUrl,
            notify: true,
            publicMetadata: { role: appRole, assignedEventIds: assignedEventIds || [], name: name || '' },
            expiresInDays,
        });
        return NextResponse.json({ success: true, message: 'Secure invitation sent', invitationId: invitation.id });

    } catch (error: any) {
        console.error('Create user error:', error);
        const msg = error.errors?.[0]?.longMessage || error.errors?.[0]?.message || error.message;
        return NextResponse.json({ error: msg || 'Failed to create user' }, { status: 500 });
    }
}

// GET: List all Clerk users with their roles
export async function GET(request: Request) {
    try {
        const { userId, role: currentRole } = await getCurrentClerkRole();
        if (!userId) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const client = await clerkClient();
        if (currentRole !== 'ADMIN') {
            return NextResponse.json({ error: 'Only admins can view users' }, { status: 403 });
        }

        const { searchParams } = new URL(request.url);
        const { page, pageSize, skip } = parsePagination(searchParams);
        const q = (searchParams.get('q') || '').trim();

        const users = await client.users.getUserList({ limit: pageSize, offset: skip, ...(q ? { query: q } : {}) });

        const stored = await prisma.user.findMany({ where: { id: { in: users.data.map(user => user.id) } }, select: { id: true, role: true, assignedEventIds: true, isActive: true } });
        const storedById = new Map(stored.map(user => [user.id, user]));
        const formattedUsers = users.data.map(user => ({
            id: user.id,
            email: user.emailAddresses[0]?.emailAddress || '',
            name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Unknown',
            role: user.banned || user.locked ? 'UNAUTHORIZED' : resolveAppAccess(user.publicMetadata, storedById.get(user.id) || null).role,
            assignedEventIds: resolveAppAccess(user.publicMetadata, storedById.get(user.id) || null).assignedEventIds,
            createdAt: user.createdAt
            , lastActiveAt: user.lastActiveAt ? new Date(user.lastActiveAt).toISOString() : null
            , lastSignInAt: user.lastSignInAt ? new Date(user.lastSignInAt).toISOString() : null
            , accountStatus: user.banned ? 'banned' : user.locked ? 'locked' : 'active'
            , membershipActivityStatus: user.lastActiveAt && Date.now() - user.lastActiveAt < 30 * 86400000 ? 'active' : 'inactive'
        }));

        return NextResponse.json({ items: formattedUsers, pagination: paginationMeta(page, pageSize, users.totalCount) });

    } catch (error: any) {
        console.error('Get users error:', error);
        return NextResponse.json({ error: 'Failed to get users' }, { status: 500 });
    }
}

// DELETE: Remove a user from Clerk
export async function DELETE(request: Request) {
    try {
        const { userId: currentUserId, role: currentRole } = await getCurrentClerkRole();
        if (!currentUserId) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const client = await clerkClient();
        if (currentRole !== 'ADMIN') {
            return NextResponse.json({ error: 'Only admins can delete users' }, { status: 403 });
        }

        const { searchParams } = new URL(request.url);
        const userIdToDelete = searchParams.get('userId');

        if (!userIdToDelete) {
            return NextResponse.json({ error: 'userId is required' }, { status: 400 });
        }

        // Don't allow deleting yourself
        if (userIdToDelete === currentUserId) {
            return NextResponse.json({ error: 'Cannot delete your own account' }, { status: 400 });
        }

        await prisma.user.updateMany({ where: { id: userIdToDelete }, data: { isActive: false, role: 'UNAUTHORIZED', assignedEventIds: [] } });
        await client.users.deleteUser(userIdToDelete);

        return NextResponse.json({ success: true, message: 'User deleted' });

    } catch (error: any) {
        console.error('Delete user error:', error);
        return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 });
    }
}
