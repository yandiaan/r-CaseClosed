import { describe, expect, it } from 'vitest';
import { userKey } from '../../src/server/storage/keys';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import { createProfileStore } from '../../src/server/storage/profileStore';

describe('storage/profileStore', () => {
  it('returns default profile values when user hash does not exist', async () => {
    const redis = createMemoryRedis();
    const profiles = createProfileStore(redis);

    const profile = await profiles.get('t2_newbie');
    expect(profile).toEqual({
      lang: 'en',
      flairOptIn: false,
      streak: 0,
      best: 0,
      lastDate: null,
      solved: 0,
      perfect: 0,
      rank: 'rookie',
    });
  });

  it('updates settings selectively while leaving null/absent fields unchanged', async () => {
    const redis = createMemoryRedis();
    const profiles = createProfileStore(redis);

    // No-op patch
    const initial = await profiles.setSettings('t2_u1', {
      lang: null,
      flairOptIn: null,
    });
    expect(initial.lang).toBe('en');
    expect(initial.flairOptIn).toBe(false);
    expect(redis.writeCount).toBe(0);

    // Change only lang
    const afterLang = await profiles.setSettings('t2_u1', { lang: 'id' });
    expect(afterLang.lang).toBe('id');
    expect(afterLang.flairOptIn).toBe(false);

    // Change only flairOptIn, lang null leaves 'id' untouched
    const afterFlair = await profiles.setSettings('t2_u1', {
      lang: null,
      flairOptIn: true,
    });
    expect(afterFlair.lang).toBe('id');
    expect(afterFlair.flairOptIn).toBe(true);

    const raw = await redis.hGetAll(userKey('t2_u1'));
    expect(raw.lang).toBe('id');
    expect(raw.flairOptIn).toBe('true');
  });

  it('tracks consecutive streaks across month/year boundaries, resets on gaps, and counts COLD_CASE', async () => {
    const redis = createMemoryRedis();
    const profiles = createProfileStore(redis);

    await profiles.setSettings('t2_u2', { lang: 'id', flairOptIn: true });

    const d1 = await profiles.applyFinished('t2_u2', '2026-12-30', 'CASE_CLOSED');
    expect(d1).toMatchObject({
      lang: 'id',
      flairOptIn: true,
      streak: 1,
      best: 1,
      lastDate: '2026-12-30',
      solved: 1,
      perfect: 0,
      rank: 'rookie',
    });

    // Consecutive across year boundary (Dec 31 -> Jan 01)
    const d2 = await profiles.applyFinished('t2_u2', '2026-12-31', 'PERFECT');
    expect(d2).toMatchObject({
      streak: 2,
      best: 2,
      lastDate: '2026-12-31',
      solved: 2,
      perfect: 1,
    });

    // COLD_CASE increments streak/best without incrementing solved/perfect
    const d3 = await profiles.applyFinished('t2_u2', '2027-01-01', 'COLD_CASE');
    expect(d3).toMatchObject({
      streak: 3,
      best: 3,
      lastDate: '2027-01-01',
      solved: 2,
      perfect: 1,
    });

    // Gap skips 2027-01-02 -> resets streak to 1, preserves best 3
    const d4 = await profiles.applyFinished('t2_u2', '2027-01-03', 'CASE_CLOSED');
    expect(d4).toMatchObject({
      streak: 1,
      best: 3,
      lastDate: '2027-01-03',
      solved: 3,
      perfect: 1,
    });
  });

  it('promotes rank at thresholds 5 / 15 / 40', async () => {
    const redis = createMemoryRedis();
    const profiles = createProfileStore(redis);

    // Seed 4 solved cases
    await redis.hSet(userKey('t2_rank'), {
      solved: '4',
      perfect: '1',
      streak: '4',
      best: '4',
      lastDate: '2026-11-30',
    });

    expect((await profiles.get('t2_rank')).rank).toBe('rookie');

    const fifth = await profiles.applyFinished('t2_rank', '2026-12-01', 'CASE_CLOSED');
    expect(fifth.solved).toBe(5);
    expect(fifth.rank).toBe('detective');

    await redis.hSet(userKey('t2_rank'), { solved: '14' });
    const fifteenth = await profiles.applyFinished('t2_rank', '2026-12-02', 'CASE_CLOSED');
    expect(fifteenth.solved).toBe(15);
    expect(fifteenth.rank).toBe('inspector');

    await redis.hSet(userKey('t2_rank'), { solved: '39' });
    const fortieth = await profiles.applyFinished('t2_rank', '2026-12-03', 'PERFECT');
    expect(fortieth.solved).toBe(40);
    expect(fortieth.rank).toBe('chief_detective');
  });

  it('is idempotent when applyFinished is called twice (sequentially or concurrently) for the same date', async () => {
    const redis = createMemoryRedis();
    const profiles = createProfileStore(redis);

    const [a, b] = await Promise.all([
      profiles.applyFinished('t2_idem', '2026-12-01', 'PERFECT'),
      profiles.applyFinished('t2_idem', '2026-12-01', 'PERFECT'),
    ]);

    const final = await profiles.get('t2_idem');
    expect(final).toMatchObject({
      streak: 1,
      best: 1,
      lastDate: '2026-12-01',
      solved: 1,
      perfect: 1,
    });
    expect([a.solved, b.solved].every((s) => s <= 1)).toBe(true);

    // Sequential repeat
    const repeat = await profiles.applyFinished('t2_idem', '2026-12-01', 'PERFECT');
    expect(repeat).toEqual(final);
  });
});
