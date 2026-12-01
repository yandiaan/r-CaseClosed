import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../../src/server/storage/clock';
import {
  leaderboardDayKey,
  leaderboardWeekKey,
} from '../../src/server/storage/keys';
import { createLeaderboardStore } from '../../src/server/storage/leaderboardStore';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import { createProfileStore } from '../../src/server/storage/profileStore';

describe('storage/leaderboardStore', () => {
  it('writes daily and weekly scores, orders by score desc then earlier submit, and marks current user', async () => {
    const clock = createFixedClock(Date.parse('2026-12-01T12:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const profiles = createProfileStore(redis);
    const lb = createLeaderboardStore(redis, { clock });

    await profiles.applyFinished('u_alice', '2026-12-01', 'PERFECT');
    await profiles.applyFinished('u_bob', '2026-12-01', 'CASE_CLOSED');
    await profiles.applyFinished('u_carol', '2026-12-01', 'CASE_CLOSED');

    // Submit bob before alice with identical score 1500 -> bob must rank ahead of alice
    // despite 'u_bob' > 'u_alice' lexicographically (Redis ZREVRANGE default would invert this).
    await lb.submit('2026-12-01', 'u_bob', 'bob_snoo', 1500, {
      suspicious: false,
      elapsedSec: 45,
    });
    await lb.submit('2026-12-01', 'u_alice', 'alice_snoo', 1500, {
      suspicious: false,
      elapsedSec: 45,
    });
    await lb.submit('2026-12-01', 'u_carol', 'carol_snoo', 1650, {
      suspicious: false,
      elapsedSec: 30,
    });

    // Top 2 must return carol (#1) and bob (#2), NOT alice (#3)
    const top2 = await lb.top('day', 2, { currentUserId: 'u_bob' });
    expect(top2).toEqual([
      {
        rank: 1,
        username: 'carol_snoo',
        score: 1650,
        elapsedSec: 30,
        playerRank: 'rookie',
        streak: 1,
        isCurrentUser: false,
      },
      {
        rank: 2,
        username: 'bob_snoo',
        score: 1500,
        elapsedSec: 45,
        playerRank: 'rookie',
        streak: 1,
        isCurrentUser: true,
      },
    ]);

    expect(await lb.me('day', 'u_carol')).toMatchObject({ rank: 1, score: 1650, isCurrentUser: true });
    expect(await lb.me('day', 'u_bob')).toMatchObject({ rank: 2, score: 1500, isCurrentUser: true });
    expect(await lb.me('day', 'u_alice')).toMatchObject({ rank: 3, score: 1500, isCurrentUser: true });
    expect(await lb.me('day', 'u_missing')).toBeNull();
  });

  it('excludes suspicious (< 15s) submissions from both day and week leaderboards', async () => {
    const clock = createFixedClock(Date.parse('2026-12-01T12:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const lb = createLeaderboardStore(redis, { clock });

    const res = await lb.submit('2026-12-01', 'u_fast', 'speed_hacker', 1900, {
      suspicious: true,
      elapsedSec: 5,
    });

    expect(res).toEqual({ submitted: false });
    expect(await redis.zScore(leaderboardDayKey('2026-12-01'), 'u_fast')).toBeUndefined();
    expect(await redis.zScore(leaderboardWeekKey('2026-W49'), 'u_fast')).toBeUndefined();
    expect(await lb.top('day', 10)).toEqual([]);
    expect(await lb.me('day', 'u_fast')).toBeNull();
    expect(await lb.me('week', 'u_fast')).toBeNull();
  });

  it('is idempotent per user per date so repeated submits do not double-add weekly score', async () => {
    const clock = createFixedClock(Date.parse('2026-12-01T12:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const lb = createLeaderboardStore(redis, { clock });

    const [r1, r2] = await Promise.all([
      lb.submit('2026-12-01', 'u1', 'detective_1', 1200, {
        suspicious: false,
        elapsedSec: 60,
      }),
      lb.submit('2026-12-01', 'u1', 'detective_1', 1200, {
        suspicious: false,
        elapsedSec: 60,
      }),
    ]);

    expect([r1.submitted, r2.submitted].sort()).toEqual([false, true]);
    expect(await redis.zScore(leaderboardDayKey('2026-12-01'), 'u1')).toBe(1200);
    expect(await redis.zScore(leaderboardWeekKey('2026-W49'), 'u1')).toBe(1200);

    // Sequential duplicate with different score is also ignored
    const r3 = await lb.submit('2026-12-01', 'u1', 'detective_1', 9999, {
      suspicious: false,
      elapsedSec: 20,
    });
    expect(r3.submitted).toBe(false);
    expect(await redis.zScore(leaderboardDayKey('2026-12-01'), 'u1')).toBe(1200);
    expect(await redis.zScore(leaderboardWeekKey('2026-W49'), 'u1')).toBe(1200);
  });

  it('aggregates weekly scores across ISO week boundaries (2026-12-31 vs 2027-01-04)', async () => {
    const redis = createMemoryRedis();
    const lb = createLeaderboardStore(redis);

    // 2026-12-31 (Thu) and 2027-01-01 (Fri) both belong to ISO week 2026-W53
    await lb.submit('2026-12-31', 'u1', 'alpha', 1000, { suspicious: false, elapsedSec: 50 });
    await lb.submit('2027-01-01', 'u1', 'alpha', 1100, { suspicious: false, elapsedSec: 40 });
    await lb.submit('2026-12-31', 'u2', 'beta', 1800, { suspicious: false, elapsedSec: 25 });

    // 2027-01-04 (Mon) starts ISO week 2027-W01
    await lb.submit('2027-01-04', 'u1', 'alpha', 900, { suspicious: false, elapsedSec: 70 });

    const w53Top = await lb.top('week', 10, { date: '2026-12-31' });
    expect(w53Top).toEqual([
      {
        rank: 1,
        username: 'alpha',
        score: 2100,
        elapsedSec: null,
        playerRank: 'rookie',
        streak: 0,
        isCurrentUser: false,
      },
      {
        rank: 2,
        username: 'beta',
        score: 1800,
        elapsedSec: null,
        playerRank: 'rookie',
        streak: 0,
        isCurrentUser: false,
      },
    ]);

    // Querying week using 2027-01-01 resolves to the same 2026-W53 leaderboard
    expect(await lb.me('week', 'u1', { date: '2027-01-01' })).toMatchObject({
      rank: 1,
      score: 2100,
      elapsedSec: null,
    });

    // Querying 2027-01-04 resolves to 2027-W01 only
    const w01Top = await lb.top('week', 10, { date: '2027-01-04' });
    expect(w01Top).toHaveLength(1);
    expect(w01Top[0]).toMatchObject({
      rank: 1,
      username: 'alpha',
      score: 900,
      elapsedSec: null,
    });
    expect(await lb.me('week', 'u2', { date: '2027-01-04' })).toBeNull();
  });
});
