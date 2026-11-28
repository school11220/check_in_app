import { normalizeLegacyRole, type AppRole } from './clerk-role-utils';

type StoredAccess = { role: string; assignedEventIds: string[]; isActive: boolean };

// Application access is explicit. Organization membership is not a staff grant.
export function resolveAppAccess(metadata: { role?: unknown; assignedEventIds?: unknown }, stored: StoredAccess | null) {
  const role: AppRole = stored && !stored.isActive ? 'UNAUTHORIZED'
    : normalizeLegacyRole(metadata.role ?? stored?.role);
  const assigned = metadata.assignedEventIds ?? stored?.assignedEventIds;
  return { role, assignedEventIds: Array.isArray(assigned) ? assigned.filter((id): id is string => typeof id === 'string') : [] };
}
