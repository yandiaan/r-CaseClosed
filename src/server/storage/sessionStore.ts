import { systemClock, type Clock } from './clock';
import { sessionKey } from './keys';
import type { RedisLike } from './redis';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Minimum retention period for player sessions (8 days). */
export const MIN_SESSION_TTL_MS = 8 * MS_PER_DAY;
export const DEFAULT_SESSION_TTL_MS = MIN_SESSION_TTL_MS;

export interface SessionStoreOptions {
  clock?: Clock;
  /** Session TTL in milliseconds. Must be at least `MIN_SESSION_TTL_MS` (8 days). */
  ttlMs?: number;
}

export interface CreateIfAbsentResult<T> {
  session: T;
  created: boolean;
}

export interface SessionStore<T> {
  createIfAbsent(
    date: string,
    userId: string,
    init: T,
  ): Promise<CreateIfAbsentResult<T>>;
  get(date: string, userId: string): Promise<T | null>;
  save(date: string, userId: string, value: T): Promise<void>;
}

/**
 * Generic JSON-backed session store keyed by `sess:{date}:{userId}` (PRD §4.3).
 * Uses `SET NX` on first load so concurrent requests keep exactly one session
 * and both callers receive the stored record.
 */
export function createSessionStore<T>(
  redis: RedisLike,
  options: SessionStoreOptions = {},
): SessionStore<T> {
  const clock = options.clock ?? systemClock;
  const ttlMs = options.ttlMs ?? DEFAULT_SESSION_TTL_MS;

  if (!Number.isFinite(ttlMs) || ttlMs < MIN_SESSION_TTL_MS) {
    throw new RangeError(
      `Session TTL must be at least ${MIN_SESSION_TTL_MS}ms (8 days), got ${ttlMs}`,
    );
  }

  const nextExpiration = (): Date => new Date(clock.now() + ttlMs);

  return {
    async createIfAbsent(
      date: string,
      userId: string,
      init: T,
    ): Promise<CreateIfAbsentResult<T>> {
      const key = sessionKey(date, userId);
      const serialized = JSON.stringify(init);

      const firstSet = await redis.set(key, serialized, {
        nx: true,
        expiration: nextExpiration(),
      });
      if (firstSet === 'OK') {
        return {
          session: JSON.parse(serialized) as T,
          created: true,
        };
      }

      const existing = await redis.get(key);
      if (existing !== undefined) {
        return {
          session: JSON.parse(existing) as T,
          created: false,
        };
      }

      // Rare edge case: key expired between SET NX and GET; retry SET NX once.
      const retrySet = await redis.set(key, serialized, {
        nx: true,
        expiration: nextExpiration(),
      });
      if (retrySet === 'OK') {
        return {
          session: JSON.parse(serialized) as T,
          created: true,
        };
      }

      const retryExisting = await redis.get(key);
      if (retryExisting === undefined) {
        throw new Error(`Failed to initialize or read session for key "${key}"`);
      }
      return {
        session: JSON.parse(retryExisting) as T,
        created: false,
      };
    },

    async get(date: string, userId: string): Promise<T | null> {
      const raw = await redis.get(sessionKey(date, userId));
      if (raw === undefined) {
        return null;
      }
      return JSON.parse(raw) as T;
    },

    async save(date: string, userId: string, value: T): Promise<void> {
      const key = sessionKey(date, userId);
      await redis.set(key, JSON.stringify(value), {
        expiration: nextExpiration(),
      });
    },
  };
}
