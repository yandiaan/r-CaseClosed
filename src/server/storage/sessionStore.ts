import { randomUUID } from 'node:crypto';
import { systemClock, type Clock } from './clock';
import { sessionKey, sessionLockKey } from './keys';
import type { RedisLike } from './redis';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const LOCK_TTL_MS = 5_000;
const LOCK_RETRY_DELAY_MS = 5;
const LOCK_MAX_WAIT_MS = 2_000;

/** Minimum retention period for player sessions (8 days). */
export const MIN_SESSION_TTL_MS = 8 * MS_PER_DAY;
export const DEFAULT_SESSION_TTL_MS = MIN_SESSION_TTL_MS;

export class SessionConflictError extends Error {
  readonly code = 'SESSION_CONFLICT' as const;

  constructor(message = 'Session was modified concurrently.') {
    super(message);
    this.name = 'SessionConflictError';
  }
}

export interface SessionStoreOptions {
  clock?: Clock;
  /** Session TTL in milliseconds. Must be at least `MIN_SESSION_TTL_MS` (8 days). */
  ttlMs?: number;
}

export interface CreateIfAbsentResult<T> {
  session: T;
  created: boolean;
}

export interface VersionedSession<T> {
  session: T;
  version: number;
}

export interface SessionSaveOptions {
  expectedVersion?: number;
}

export type SessionUpdateDecision<T, R> =
  | { save: true; next: T; result: R }
  | { save: false; result: R };

export interface SessionStore<T> {
  createIfAbsent(
    date: string,
    userId: string,
    init: T,
  ): Promise<CreateIfAbsentResult<T>>;
  get(date: string, userId: string): Promise<T | null>;
  getVersioned(date: string, userId: string): Promise<VersionedSession<T> | null>;
  save(
    date: string,
    userId: string,
    value: T,
    options?: SessionSaveOptions,
  ): Promise<void>;
  update<R>(
    date: string,
    userId: string,
    updater: (
      current: T | null,
    ) => Promise<SessionUpdateDecision<T, R>> | SessionUpdateDecision<T, R>,
  ): Promise<R>;
}

interface VersionedEnvelope<T> {
  __casVersion: number;
  data: T;
}

function unpackStored<T>(raw: string): VersionedSession<T> {
  const parsed = JSON.parse(raw) as unknown;
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    '__casVersion' in parsed &&
    'data' in parsed &&
    typeof (parsed as VersionedEnvelope<T>).__casVersion === 'number'
  ) {
    const env = parsed as VersionedEnvelope<T>;
    return {
      session: env.data,
      version: env.__casVersion,
    };
  }
  return {
    session: parsed as T,
    version: 0,
  };
}

function packStored<T>(version: number, data: T): string {
  const envelope: VersionedEnvelope<T> = {
    __casVersion: version,
    data,
  };
  return JSON.stringify(envelope);
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Generic JSON-backed session store keyed by `sess:{date}:{userId}` (PRD §4.3).
 * Uses `SET NX` on first load so concurrent requests keep exactly one session,
 * and a per-user short lock + monotonic `__casVersion` compare-and-set so
 * concurrent mutations (e.g. two concurrent refutes) never lose a write.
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

  async function withSessionLock<R>(
    date: string,
    userId: string,
    fn: () => Promise<R>,
  ): Promise<R> {
    const lockKey = sessionLockKey(date, userId);
    const token = randomUUID();
    const deadline = Date.now() + LOCK_MAX_WAIT_MS;
    let acquired = false;

    while (Date.now() <= deadline) {
      const res = await redis.set(lockKey, token, {
        nx: true,
        expiration: new Date(clock.now() + LOCK_TTL_MS),
      });
      if (res === 'OK') {
        acquired = true;
        break;
      }
      await delayMs(LOCK_RETRY_DELAY_MS);
    }

    if (!acquired) {
      throw new SessionConflictError(
        `Timed out waiting for session lock "${lockKey}".`,
      );
    }

    try {
      return await fn();
    } finally {
      if ((await redis.get(lockKey)) === token) {
        await redis.del(lockKey);
      }
    }
  }

  return {
    async createIfAbsent(
      date: string,
      userId: string,
      init: T,
    ): Promise<CreateIfAbsentResult<T>> {
      const key = sessionKey(date, userId);
      const cleanCopy = JSON.stringify(init);
      const serialized = packStored(1, init);

      const firstSet = await redis.set(key, serialized, {
        nx: true,
        expiration: nextExpiration(),
      });
      if (firstSet === 'OK') {
        return {
          session: JSON.parse(cleanCopy) as T,
          created: true,
        };
      }

      const existing = await redis.get(key);
      if (existing !== undefined) {
        return {
          session: unpackStored<T>(existing).session,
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
          session: JSON.parse(cleanCopy) as T,
          created: true,
        };
      }

      const retryExisting = await redis.get(key);
      if (retryExisting === undefined) {
        throw new Error(`Failed to initialize or read session for key "${key}"`);
      }
      return {
        session: unpackStored<T>(retryExisting).session,
        created: false,
      };
    },

    async get(date: string, userId: string): Promise<T | null> {
      const raw = await redis.get(sessionKey(date, userId));
      if (raw === undefined) {
        return null;
      }
      return unpackStored<T>(raw).session;
    },

    async getVersioned(
      date: string,
      userId: string,
    ): Promise<VersionedSession<T> | null> {
      const raw = await redis.get(sessionKey(date, userId));
      if (raw === undefined) {
        return null;
      }
      return unpackStored<T>(raw);
    },

    async save(
      date: string,
      userId: string,
      value: T,
      saveOptions?: SessionSaveOptions,
    ): Promise<void> {
      await withSessionLock(date, userId, async () => {
        const key = sessionKey(date, userId);
        const existingRaw = await redis.get(key);
        const currentVersion =
          existingRaw !== undefined ? unpackStored<T>(existingRaw).version : 0;

        if (
          saveOptions?.expectedVersion !== undefined &&
          saveOptions.expectedVersion !== currentVersion
        ) {
          throw new SessionConflictError(
            `Expected session version ${saveOptions.expectedVersion}, found ${currentVersion}.`,
          );
        }

        await redis.set(key, packStored(currentVersion + 1, value), {
          expiration: nextExpiration(),
        });
      });
    },

    async update<R>(
      date: string,
      userId: string,
      updater: (
        current: T | null,
      ) => Promise<SessionUpdateDecision<T, R>> | SessionUpdateDecision<T, R>,
    ): Promise<R> {
      return withSessionLock(date, userId, async () => {
        const key = sessionKey(date, userId);
        const existingRaw = await redis.get(key);
        const current =
          existingRaw !== undefined ? unpackStored<T>(existingRaw) : null;

        const decision = await updater(current ? current.session : null);
        if (decision.save) {
          const nextVersion = (current?.version ?? 0) + 1;
          await redis.set(key, packStored(nextVersion, decision.next), {
            expiration: nextExpiration(),
          });
        }
        return decision.result;
      });
    },
  };
}
