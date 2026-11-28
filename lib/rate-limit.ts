import { NextRequest, NextResponse } from 'next/server';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

type LimitConfig = {
  requests: number;
  window: `${number} s` | `${number} m` | `${number} h` | `${number} d`;
};

const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

let warnLogged = false;

const ratelimitCache = new Map<string, Ratelimit>();
const fallbackBuckets = new Map<string, { count: number; reset: number }>();
const MAX_FALLBACK_BUCKETS = 10_000;
const REDIS_RETRY_DELAY_MS = 30_000;
let redisRetryAt = 0;
let fallbackSweepAt = 0;
const fallbackNonces = new Map<string, number>();
const redis = redisUrl && redisToken ? new Redis({ url: redisUrl, token: redisToken }) : null;

function getRatelimit(config: LimitConfig) {
  if (!redisUrl || !redisToken) {
    if (!warnLogged) {
      console.warn('Using local rate limiting: Upstash Redis configuration is missing.');
      warnLogged = true;
    }
    return null;
  }

  const key = `${config.requests}:${config.window}`;
  const existing = ratelimitCache.get(key);
  if (existing) return existing;

  const redis = new Redis({
    url: redisUrl,
    token: redisToken,
  });

  const ratelimit = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(config.requests, config.window),
    analytics: true,
    timeout: 1000,
    prefix: 'eventhub:rl',
  });

  ratelimitCache.set(key, ratelimit);
  return ratelimit;
}

// Best-effort protection per server instance while shared Redis is unavailable.
// Expired buckets are reclaimed and new identifiers are rejected at the cap.
function localLimit(key: string, config: LimitConfig) {
  const now = Date.now();
  const [duration, unit] = config.window.split(' ');
  const windowMs = Number(duration) * ({ s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit] || 1000);
  let bucket = fallbackBuckets.get(key);
  if (!bucket || bucket.reset <= now) {
    if (now >= fallbackSweepAt) {
      for (const [identifier, entry] of fallbackBuckets) {
        if (entry.reset <= now) fallbackBuckets.delete(identifier);
      }
      fallbackSweepAt = now + 1000;
    }
    if (bucket) fallbackBuckets.delete(key);
    if (fallbackBuckets.size >= MAX_FALLBACK_BUCKETS) {
      return { success: false, limit: config.requests, remaining: 0, reset: now + windowMs };
    }
    bucket = { count: 0, reset: now + windowMs };
    fallbackBuckets.set(key, bucket);
  }
  bucket.count = Math.min(bucket.count + 1, config.requests + 1);
  return {
    success: bucket.count <= config.requests,
    limit: config.requests,
    remaining: Math.max(0, config.requests - bucket.count),
    reset: bucket.reset,
  };
}

function getClientIp(request: Pick<NextRequest, 'headers'>): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp;

  return 'unknown';
}

export async function enforceRateLimit(
  request: Pick<NextRequest, 'headers'>,
  keyPrefix: string,
  config: LimitConfig,
  userId?: string | null
) {
  const identifier = userId ? `user:${userId}` : `ip:${getClientIp(request)}`;
  const key = `${keyPrefix}:${identifier}`;
  let result;
  if (Date.now() >= redisRetryAt) {
    try {
      const ratelimit = getRatelimit(config);
      if (ratelimit) {
        const remoteResult = await ratelimit.limit(key);
        // Analytics failures must not become unhandled rejections.
        void remoteResult.pending.catch(() => undefined);
        if (remoteResult.reason === 'timeout') throw new Error('Redis rate limit timed out');
        result = remoteResult;
      }
    } catch {
      redisRetryAt = Date.now() + REDIS_RETRY_DELAY_MS;
      console.warn('Upstash Redis rate limiting is unavailable; using local limits for 30 seconds.');
    }
  }
  result ??= localLimit(`${config.requests}:${config.window}:${key}`, config);

  if (!result.success) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      {
        status: 429,
        headers: {
          'X-RateLimit-Limit': String(result.limit),
          'X-RateLimit-Remaining': String(result.remaining),
          'X-RateLimit-Reset': String(result.reset),
        },
      }
    );
  }

  return null;
}

/** Atomically consume a QR nonce when shared Redis is configured. */
export async function consumeReplayNonce(nonce: string, ttlSeconds = 600): Promise<boolean> {
  if (redis) {
    const result = await redis.set(`eventhub:qr:nonce:${nonce}`, '1', { nx: true, ex: ttlSeconds });
    return result === 'OK';
  }

  const now = Date.now();
  for (const [value, expiresAt] of fallbackNonces) {
    if (expiresAt <= now) fallbackNonces.delete(value);
  }
  if (fallbackNonces.has(nonce)) return false;
  fallbackNonces.set(nonce, now + ttlSeconds * 1000);
  return true;
}
