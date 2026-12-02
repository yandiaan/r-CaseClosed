import { describe, expect, it } from 'vitest';
import { generateCase } from '../../src/server/core/caseGenerator';
import {
  accuse,
  ask,
  createSession,
  inspect,
  refute,
  type SessionRecord,
} from '../../src/server/core/engine';
import type { Case } from '../../src/server/core/types';
import { createFixedClock } from '../../src/server/storage/clock';
import { createFinishCase, onCaseFinished } from '../../src/server/storage/finishCase';
import {
  leaderboardDayKey,
  leaderboardWeekKey,
  statsKey,
  suspiciousKey,
} from '../../src/server/storage/keys';
import { createLeaderboardStore } from '../../src/server/storage/leaderboardStore';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import { createProfileStore } from '../../src/server/storage/profileStore';
import { createStatsStore } from '../../src/server/storage/statsStore';

function playSolvedSession(
  c: Case,
  startedAt: number,
  elapsedMs: number,
  wrongSuspectFirst?: string,
): SessionRecord {
  let s = createSession(c, startedAt);
  let t = startedAt + 1000;

  for (const obj of c.sceneObjects) {
    const res = inspect(c, s, obj.id, t);
    if (!res.ok) throw new Error(res.message);
    s = res.session;
    t += 500;
  }
  for (const sus of c.suspects) {
    const res = ask(c, s, sus.id, t);
    if (!res.ok) throw new Error(res.message);
    s = res.session;
    t += 500;
  }
  const keyEv = c.evidence.find((ev) => ev.id === c.keyEvidenceIds[0]);
  if (keyEv?.refutes) {
    const res = refute(c, s, keyEv.refutes, keyEv.id, t);
    if (!res.ok) throw new Error(res.message);
    s = res.session;
  }

  if (wrongSuspectFirst) {
    const wrongRes = accuse(
      c,
      s,
      {
        culpritIds: [wrongSuspectFirst],
        method: null,
        keyEvidenceId: null,
      },
      startedAt + Math.min(elapsedMs - 1000, 16_000),
    );
    if (!wrongRes.ok) throw new Error(wrongRes.message);
    s = wrongRes.session;
  }

  const accRes = accuse(
    c,
    s,
    {
      culpritIds: c.culprits,
      method: c.method,
      keyEvidenceId: c.keyEvidenceIds[0] ?? null,
    },
    startedAt + elapsedMs,
  );
  if (!accRes.ok) throw new Error(accRes.message);
  return accRes.session;
}

function playColdCaseSession(c: Case, startedAt: number): SessionRecord {
  let s = createSession(c, startedAt);
  const innocents = c.suspects
    .map((sus) => sus.id)
    .filter((id) => !c.culprits.includes(id));

  for (let i = 0; i < 3; i += 1) {
    const target = innocents[i % innocents.length]!;
    const accRes = accuse(
      c,
      s,
      {
        culpritIds: [target],
        method: i === 0 ? null : c.method,
        keyEvidenceId: null,
      },
      startedAt + 20_000 + i * 1000,
    );
    if (!accRes.ok) throw new Error(accRes.message);
    s = accRes.session;
  }
  return s;
}

describe('storage/statsStore', () => {
  it('counts incPlayed once per user per date and tracks shares/accuse/finished idempotency rules', async () => {
    const redis = createMemoryRedis();
    const stats = createStatsStore(redis);
    const date = '2026-12-01';

    expect(await stats.incPlayed(date, 'u1')).toBe(true);
    expect(await stats.incPlayed(date, 'u1')).toBe(false);
    expect(await stats.incPlayed(date, 'u2')).toBe(true);
    expect(await stats.incPlayed(date, 'u3')).toBe(true);

    // Concurrent incPlayed for same user counts once
    const [pA, pB] = await Promise.all([
      stats.incPlayed(date, 'u4'),
      stats.incPlayed(date, 'u4'),
    ]);
    expect([pA, pB].sort()).toEqual([false, true]);

    await stats.recordFinished(date, 'CASE_CLOSED');
    await stats.recordFinished(date, 'PERFECT');
    await stats.recordFinished(date, 'COLD_CASE');

    // Shares counter
    expect(await stats.incShares(date)).toBe(1);
    expect(await stats.incShares(date)).toBe(2);
    expect(await redis.hGet(statsKey(date), 'shares')).toBe('2');

    // Accuse distribution: 1 + 2 + 0 + 0 = 3 total -> 33%, 67%, 0%, 0%
    await stats.recordAccuse(date, ['s0']);
    await stats.recordAccuse(date, ['s1', 's1']);

    const summary = await stats.get(date, ['s0', 's1', 's2', 's3']);
    expect(summary).toEqual({
      played: 4,
      finished: 3,
      solvedRate: 67, // 2 / 3 = 66.666 -> 67
      perfectCount: 1,
      accuseDistribution: [
        { suspectId: 's0', count: 1, percentage: 33 },
        { suspectId: 's1', count: 2, percentage: 67 },
        { suspectId: 's2', count: 0, percentage: 0 },
        { suspectId: 's3', count: 0, percentage: 0 },
      ],
    });
  });

  it('returns zeroed stats when no activity exists and rounds percentages to 0-100 integers', async () => {
    const redis = createMemoryRedis();
    const stats = createStatsStore(redis);
    const date = '2026-12-02';

    expect(await stats.get(date, ['s0', 's1'])).toEqual({
      played: 0,
      finished: 0,
      solvedRate: 0,
      perfectCount: 0,
      accuseDistribution: [
        { suspectId: 's0', count: 0, percentage: 0 },
        { suspectId: 's1', count: 0, percentage: 0 },
      ],
    });

    await stats.recordAccuse(date, ['s0', 's0', 's1']);
    await stats.recordFinished(date, 'PERFECT');
    await stats.recordFinished(date, 'COLD_CASE');
    await stats.recordFinished(date, 'COLD_CASE');

    const computed = await stats.get(date);
    expect(computed).toEqual({
      played: 0,
      finished: 3,
      solvedRate: 33, // 1 / 3 = 33.33 -> 33
      perfectCount: 1,
      accuseDistribution: [
        { suspectId: 's0', count: 2, percentage: 67 },
        { suspectId: 's1', count: 1, percentage: 33 },
      ],
    });
  });
});

describe('storage/finishCase', () => {
  it('orchestrates profile, leaderboard, and stats exactly once per (date, user) even on concurrent/retry calls', async () => {
    const date = '2026-12-01';
    const startedAt = Date.parse('2026-12-01T10:00:00.000Z');
    const clock = createFixedClock(startedAt + 30_000);
    const redis = createMemoryRedis({ clock });

    const c = generateCase({
      secret: 'test-secret',
      subredditId: 't5_sub',
      subredditName: 'CaseClosedTest',
      date,
    });
    const innocent = c.suspects.find((sus) => !c.culprits.includes(sus.id))!.id;
    const session = playSolvedSession(c, startedAt, 30_000, innocent);

    const finisher = createFinishCase({ redis, clock });

    const [first, second] = await Promise.all([
      finisher.onCaseFinished({
        date,
        userId: 'u_det',
        username: 'detective_one',
        session,
        case: c,
      }),
      finisher.onCaseFinished({
        date,
        userId: 'u_det',
        username: 'detective_one',
        session,
        case: c,
      }),
    ]);

    expect([first.applied, second.applied].sort()).toEqual([false, true]);

    // Retry sequentially as well
    const retry = await onCaseFinished(
      {
        date,
        userId: 'u_det',
        username: 'detective_one',
        session,
        case: c,
      },
      { redis, clock },
    );
    expect(retry.applied).toBe(false);
    expect(retry.leaderboardSubmitted).toBe(false);
    expect(retry.rankInSub).toBe(1);

    const profiles = createProfileStore(redis);
    const lb = createLeaderboardStore(redis, { clock });
    const stats = createStatsStore(redis);

    // Profile updated once
    expect(await profiles.get('u_det')).toMatchObject({
      streak: 1,
      best: 1,
      lastDate: date,
      solved: 1,
      perfect: 1,
      rank: 'rookie',
    });

    // Leaderboard written once (not doubled in week)
    expect(await redis.zScore(leaderboardDayKey(date), 'u_det')).toBe(
      session.result!.score,
    );
    expect(await redis.zScore(leaderboardWeekKey('2026-W49'), 'u_det')).toBe(
      session.result!.score,
    );
    expect(await lb.me('day', 'u_det')).toMatchObject({
      rank: 1,
      score: session.result!.score,
      elapsedSec: 30,
      streak: 1,
    });

    // Stats counted once (1 played, 1 finished, 1 perfect, 2 accuse actions from log)
    const suspectIds = c.suspects.map((sus) => sus.id);
    const st = await stats.get(date, suspectIds);
    expect(st.played).toBe(1);
    expect(st.finished).toBe(1);
    expect(st.solvedRate).toBe(100);
    expect(st.perfectCount).toBe(1);
    const totalAccuses = st.accuseDistribution.reduce((sum, x) => sum + x.count, 0);
    expect(totalAccuses).toBe(2);
  });

  it('excludes fast (< 15s) suspicious solves and COLD_CASE from leaderboard while still updating streak and stats', async () => {
    const date = '2026-12-01';
    const startedAt = Date.parse('2026-12-01T10:00:00.000Z');
    const clock = createFixedClock(startedAt + 10_000);
    const redis = createMemoryRedis({ clock });

    const c = generateCase({
      secret: 'test-secret',
      subredditId: 't5_sub',
      subredditName: 'CaseClosedTest',
      date,
    });

    const fastSession = playSolvedSession(c, startedAt, 10_000);
    expect(fastSession.result?.flaggedFast).toBe(true);

    const fastRes = await onCaseFinished(
      {
        date,
        userId: 'u_fast',
        username: 'fast_user',
        session: fastSession,
        case: c,
      },
      { redis, clock },
    );
    expect(fastRes.applied).toBe(true);
    expect(fastRes.leaderboardSubmitted).toBe(false);
    expect(fastRes.rankInSub).toBeNull();
    expect(fastRes.profile.streak).toBe(1);
    expect(fastRes.profile.solved).toBe(1);
    expect(await redis.zScore(leaderboardDayKey(date), 'u_fast')).toBeUndefined();
    expect(await redis.zScore(leaderboardWeekKey('2026-W49'), 'u_fast')).toBeUndefined();
    const fastSusp = await redis.hGet(suspiciousKey(date), 'u_fast');
    expect(fastSusp).toBeDefined();
    expect(JSON.parse(fastSusp!)).toMatchObject({
      username: 'fast_user',
      elapsedSec: 10,
      outcome: 'PERFECT',
    });

    const coldSession = playColdCaseSession(c, startedAt);
    expect(coldSession.result?.outcome).toBe('COLD_CASE');

    const coldRes = await onCaseFinished(
      {
        date,
        userId: 'u_cold',
        username: 'cold_user',
        session: coldSession,
        case: c,
      },
      { redis, clock },
    );
    expect(coldRes.applied).toBe(true);
    expect(coldRes.leaderboardSubmitted).toBe(false);
    expect(coldRes.rankInSub).toBeNull();
    expect(coldRes.profile.streak).toBe(1);
    expect(coldRes.profile.solved).toBe(0);

    expect(coldRes.communityStats.played).toBe(2);
    expect(coldRes.communityStats.finished).toBe(2);
    expect(coldRes.communityStats.solvedRate).toBe(50);
  });
});
