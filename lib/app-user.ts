import { clerkClient } from '@clerk/nextjs/server';
import { upsertUserFromClerk } from '@/lib/user-sync';
import { resolveAppAccess } from '@/lib/app-access';

export async function getAppUser(userId: string) {
  const clerkUser = await (await clerkClient()).users.getUser(userId);
  // A failed database sync must fail closed, never bypass a local suspension.
  const stored = await upsertUserFromClerk(clerkUser);
  const access = resolveAppAccess(clerkUser.publicMetadata, stored);
  if (clerkUser.banned || clerkUser.locked || !stored) access.role = 'UNAUTHORIZED';
  return { id: userId, name: stored?.name || stored?.email || '', email: stored?.email || '', ...access };
}
