import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { Ratelimit } from '@upstash/ratelimit';
import { NextRequest } from 'next/server';

async function main() {
  // No real Redis requests: exercise the production guard with a failing SDK.
  process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.com';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-only';
  let now = 1_800_000_000_000;
  mock.method(Date, 'now', () => now);
  mock.method(console, 'warn', () => undefined);
  let calls = 0;
  let mode: 'offline' | 'healthy' | 'denied' | 'timeout' = 'offline';
  mock.method(globalThis, 'fetch', async () => Response.json([{ result: 1 }]));
  mock.method(Ratelimit, 'slidingWindow', () => () => ({ limit: async () => {
    calls += 1;
    if (mode === 'offline') throw new TypeError('fetch failed: getaddrinfo ENOTFOUND');
    if (mode === 'timeout') return new Promise(() => undefined);
    return {
      success: mode !== 'denied', limit: 2, remaining: mode === 'denied' ? 0 : 1,
      reset: now + 60_000, pending: Promise.reject(new Error('Analytics unavailable')),
    };
  } }));

  const { enforceRateLimit } = await import('../lib/rate-limit');
  const request = new NextRequest('https://eventhub.example/api/tickets', {
    headers: { 'x-forwarded-for': '192.0.2.1' },
  });
  const config = { requests: 2, window: '1 m' } as const;
  const check = (prefix = 'ticket-create', userId?: string) => enforceRateLimit(request, prefix, config, userId);

  assert.equal(await check(), null, 'Redis DNS failure must not crash checkout');
  assert.equal(await check(), null);
  const blocked = await check();
  assert.equal(blocked?.status, 429, 'local fallback must enforce the request budget');
  assert.equal(blocked?.headers.get('X-RateLimit-Limit'), '2');
  assert.equal(blocked?.headers.get('X-RateLimit-Remaining'), '0');
  assert.equal(calls, 1, 'cooldown must skip the failed Redis host');
  assert.equal(await check('razorpay-order'), null, 'endpoints need independent budgets');
  assert.equal(await check('ticket-create', 'user-1'), null, 'users need independent budgets');
  assert.equal(await check('ticket-create', 'user-2'), null);
  const otherIp = new NextRequest(request.url, { headers: { 'x-forwarded-for': '192.0.2.2' } });
  assert.equal(await enforceRateLimit(otherIp, 'ticket-create', config), null);

  now += 60_001;
  assert.equal(await check(), null, 'expired local windows must reset');
  mode = 'healthy';
  now += 30_001;
  assert.equal(await check(), null, 'shared rate limiting must recover after the cooldown');
  mode = 'denied';
  assert.equal((await check())?.status, 429, 'a real Redis denial must not fall back');

  mode = 'timeout';
  assert.equal(await check('timeout'), null);
  assert.equal(await check('timeout'), null);
  assert.equal((await check('timeout'))?.status, 429, 'SDK timeout responses must also enforce local limits');

  let rejected = 0;
  for (let index = 0; index <= 10_000; index += 1) {
    if (await check('bounded', `user-${index}`)) rejected += 1;
  }
  assert.ok(rejected > 0, 'new identities must not grow fallback memory beyond its cap');
  assert.equal(await check('bounded', 'user-0'), null, 'existing identities retain their budget at the cap');
  now += 60_001;
  mode = 'offline';
  assert.equal(await check('bounded', 'new-user'), null, 'expired buckets must be reclaimed');

  await new Promise(resolve => setImmediate(resolve));
  console.log('Rate limit outage, timeout, recovery, and isolation tests passed.');
}

main().finally(() => mock.restoreAll()).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
