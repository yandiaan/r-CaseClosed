import { describe, expect, it } from 'vitest';
import type { Clock } from '../../src/server/storage/clock';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import {
  createSessionStore,
  MIN_SESSION_TTL_MS,
} from '../../src/server/storage/sessionStore';

interface TestSession {
  id: string;
  start: number;
  inspected: string[];
  cred: number;
  done: boolean;
}

function createManualClock(startIso: string): {
  clock: Clock;
  advanceMs: (deltaMs: number) => void;
} {
  let currentMs = Date.parse(startIso);
  return {
    clock: { now: () => currentMs },
    advanceMs: (deltaMs: number) => {
      currentMs += deltaMs;
    },
  };
}

describe('storage/sessionStore + MemoryRedis', () => {
  it('handles concurrent createIfAbsent NX race with exactly one write and identical stored session', async () => {
    const { clock } = createManualClock('2026-12-01T10:00:00.000Z');
    const redis = createMemoryRedis({ clock });
    const store = createSessionStore<TestSession>(redis, { clock });

    const firstInit: TestSession = {
      id: 'first-caller',
      start: clock.now(),
      inspected: [],
      cred: 3,
      done: false,
    };
    const secondInit: TestSession = {
      id: 'second-caller',
      start: clock.now() + 50,
      inspected: ['obj_chair'],
      cred: 2,
      done: false,
    };

    const [resA, resB] = await Promise.all([
      store.createIfAbsent('2026-12-01', 't2_detective', firstInit),
      store.createIfAbsent('2026-12-01', 't2_detective', secondInit),
    ]);

    expect(redis.writeCount).toBe(1);
    expect([resA.created, resB.created].sort()).toEqual([false, true]);
    expect(resA.session).toEqual(firstInit);
    expect(resB.session).toEqual(firstInit);

    const persisted = await store.get('2026-12-01', 't2_detective');
    expect(persisted).toEqual(firstInit);
  });

  it('persists updates via save and returns null for missing sessions', async () => {
    const { clock } = createManualClock('2026-12-01T12:00:00.000Z');
    const redis = createMemoryRedis({ clock });
    const store = createSessionStore<TestSession>(redis, { clock });

    expect(await store.get('2026-12-01', 't2_missing')).toBeNull();

    const init: TestSession = {
      id: 's1',
      start: clock.now(),
      inspected: [],
      cred: 3,
      done: false,
    };
    await store.createIfAbsent('2026-12-01', 't2_u1', init);

    const updated: TestSession = {
      ...init,
      inspected: ['obj_mug', 'obj_chair'],
      cred: 2,
    };
    await store.save('2026-12-01', 't2_u1', updated);

    expect(await store.get('2026-12-01', 't2_u1')).toEqual(updated);
  });

  it('retains sessions for at least 8 days and expires them afterward', async () => {
    const { clock, advanceMs } = createManualClock('2026-12-01T00:00:00.000Z');
    const redis = createMemoryRedis({ clock });
    const store = createSessionStore<TestSession>(redis, { clock });

    const init: TestSession = {
      id: 'ttl-test',
      start: clock.now(),
      inspected: [],
      cred: 3,
      done: false,
    };
    await store.createIfAbsent('2026-12-01', 't2_u2', init);

    const key = 'sess:2026-12-01:t2_u2';
    const expiresAt = redis.peekExpirationMs(key);
    expect(expiresAt).toBe(clock.now() + MIN_SESSION_TTL_MS);

    // Still alive 1ms before 8 days
    advanceMs(MIN_SESSION_TTL_MS - 1);
    expect(await store.get('2026-12-01', 't2_u2')).toEqual(init);

    // Expired at exactly 8 days
    advanceMs(1);
    expect(await store.get('2026-12-01', 't2_u2')).toBeNull();
    expect(await redis.exists(key)).toBe(0);
  });

  it('rejects session TTL shorter than 8 days', () => {
    const redis = createMemoryRedis();
    expect(() =>
      createSessionStore<TestSession>(redis, { ttlMs: MIN_SESSION_TTL_MS - 1 }),
    ).toThrow(RangeError);
  });

  it('honors MemoryRedis nx, xx, del, and expiry independently', async () => {
    const { clock, advanceMs } = createManualClock('2026-12-01T00:00:00.000Z');
    const redis = createMemoryRedis({ clock });

    // xx on missing key fails
    expect(await redis.set('k1', 'v1', { xx: true })).toBe('');
    // nx on missing key succeeds
    expect(
      await redis.set('k1', 'v1', {
        nx: true,
        expiration: new Date(clock.now() + 5_000),
      }),
    ).toBe('OK');
    // nx on existing key fails
    expect(await redis.set('k1', 'v2', { nx: true })).toBe('');
    expect(await redis.get('k1')).toBe('v1');
    expect(await redis.exists('k1')).toBe(1);

    // After expiration, nx succeeds again
    advanceMs(5_000);
    expect(await redis.get('k1')).toBeUndefined();
    expect(await redis.set('k1', 'v3', { nx: true })).toBe('OK');
    expect(await redis.get('k1')).toBe('v3');

    await redis.del('k1');
    expect(await redis.exists('k1')).toBe(0);
  });
});
