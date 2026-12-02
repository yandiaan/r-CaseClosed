import type { MiddlewareHandler } from 'hono';
import { rateLimitKey } from '../storage/keys';
import { apiError } from './errors';
import { resolveAuthContext, type RouteServices } from './services';

export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 10;
export const DEFAULT_RATE_LIMIT_WINDOW_SEC = 1;
export const RATE_LIMIT_EXCLUDED_PATHS = new Set<string>(['/api/health']);

export interface RateLimitOptions {
  maxRequests?: number;
  windowSec?: number;
}

/**
 * Per-user fixed-window rate limiter on `/api/*` (PRD §4.6: <= 10 req/s per userId).
 * Runs after auth so unauthenticated requests receive 401 without touching Redis,
 * and skips `/api/health`.
 */
export function createRateLimitMiddleware(
  services: RouteServices,
  options: RateLimitOptions = {},
): MiddlewareHandler {
  const maxRequests = options.maxRequests ?? DEFAULT_RATE_LIMIT_MAX_REQUESTS;
  const windowSecLength = options.windowSec ?? DEFAULT_RATE_LIMIT_WINDOW_SEC;
  const expireSeconds = Math.max(2, windowSecLength + 1);

  return async (c, next) => {
    if (RATE_LIMIT_EXCLUDED_PATHS.has(c.req.path)) {
      await next();
      return;
    }

    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) {
      return auth.response;
    }

    const nowSec = Math.floor(services.clock.now() / 1000);
    const windowBucket = Math.floor(nowSec / windowSecLength);
    const key = rateLimitKey(auth.ctx.userId, windowBucket);

    const count = await services.redis.incrBy(key, 1);
    if (count === 1) {
      await services.redis.expire(key, expireSeconds);
    }

    if (count > maxRequests) {
      c.header('Retry-After', String(windowSecLength));
      return apiError(
        c,
        'RATE_LIMITED',
        `Rate limit exceeded. Maximum ${maxRequests} requests per ${windowSecLength}s.`,
        429,
      );
    }

    await next();
  };
}
