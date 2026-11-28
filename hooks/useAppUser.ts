'use client';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import type { AppRole } from '@/lib/clerk-role-utils';

type AppUser = { id: string; role: AppRole; assignedEventIds: string[] };
export function useAppUser() {
  const { userId, orgId, isLoaded } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; attempt: number; user: AppUser | null; error: string | null } | null>(null);
  const key = `${userId || ''}:${orgId || ''}`;
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    if (!isLoaded || !userId) return;
    const controller = new AbortController();
    fetch('/api/auth/me', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 403 ? 'Your account does not have staff access.' : 'Unable to verify your account. Please retry.');
        return await response.json() as AppUser;
      })
      .then(user => { if (!controller.signal.aborted) setResult({ key, attempt, user, error: null }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ key, attempt, user: null, error: error instanceof Error ? error.message : 'Unable to verify your account.' }); });
    return () => controller.abort();
  }, [isLoaded, userId, key, attempt]);
  const current = isLoaded && userId && result?.key === key && result.attempt === attempt ? result : null;
  return { user: current?.user || null, error: current?.error || null, isLoaded: isLoaded && (!userId || current !== null), retry };
}
