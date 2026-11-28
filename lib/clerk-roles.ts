import { auth } from '@clerk/nextjs/server';
import { type AppRole } from '@/lib/clerk-role-utils';
import { getAppUser } from '@/lib/app-user';
export { resolveRole, normalizeLegacyRole } from '@/lib/clerk-role-utils';
export type { AppRole } from '@/lib/clerk-role-utils';

export async function getCurrentClerkRole() {
  const { userId, orgId } = await auth();
  if (!userId) return { userId: null, orgId: null, role: 'UNAUTHORIZED' as AppRole };

  const user = await getAppUser(userId);
  return {
    userId,
    orgId: orgId || null,
    role: user.role,
  };
}

export function clerkRoleKey(role: string): string {
  return role.startsWith('org:') ? role : `org:${role.toLowerCase()}`;
}
