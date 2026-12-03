import { describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../../src/server/api/app';
import type { RedditLike } from '../../src/server/api/reddit';
import { generateCase } from '../../src/server/core/caseGenerator';
import {
  UnauthenticatedError,
  type RequestContext,
} from '../../src/server/devvit/context';
import type { Clock } from '../../src/server/storage/clock';
import {
  dailyPostKey,
  postKey,
  leaderboardDayKey,
  leaderboardWeekKey,
  statsKey,
  userKey,
} from '../../src/server/storage/keys';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import type {
  AccuseResponse,
  ApiErrorResponse,
  InitResponse,
  LeaderboardResponse,
  PlayerHubResponse,
  SettingsResponse,
  ShareResponse,
} from '../../src/shared/types/api';

const TEST_SECRET = 'social-routes-test-secret';

interface FakeRedditCall {
  comments: Array<{ id: string; text: string; runAs?: 'USER' | 'APP' }>;
  setFlairs: Array<{ subredditName: string; username: string; text?: string }>;
  removedFlairs: Array<{ subredditName: string; username: string }>;
}

function createFakeReddit(options?: {
  failFlair?: boolean;
  snoovatars?: Record<string, string>;
}): { reddit: RedditLike; calls: FakeRedditCall } {
  const calls: FakeRedditCall = {
    comments: [],
    setFlairs: [],
    removedFlairs: [],
  };
  let commentSeq = 0;

  const reddit: RedditLike = {
    async submitComment(opts) {
      commentSeq += 1;
      calls.comments.push(opts);
      const id = `t1_fake_${commentSeq}`;
      return {
        id,
        url: `https://www.reddit.com/r/CaseClosed/comments/mockpost/${id}/`,
      };
    },
    async setUserFlair(opts) {
      if (options?.failFlair) {
        const err = new Error('User flair is disabled by subreddit moderators');
        (err as Error & { code: string }).code = 'FLAIR_DISABLED';
        throw err;
      }
      calls.setFlairs.push({
        subredditName: opts.subredditName,
        username: opts.username,
        text: opts.text,
      });
    },
    async removeUserFlair(subredditName, username) {
      if (options?.failFlair) {
        const err = new Error('User flair is disabled by subreddit moderators');
        (err as Error & { code: string }).code = 'FLAIR_DISABLED';
        throw err;
      }
      calls.removedFlairs.push({ subredditName, username });
    },
    async getSnoovatarUrl(username) {
      return options?.snoovatars?.[username];
    },
  };

  return { reddit, calls };
}

function postJson(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function createHarness(options?: {
  initialMs?: number;
  failFlair?: boolean;
  snoovatars?: Record<string, string>;
  postId?: string;
}) {
  let nowMs = options?.initialMs ?? Date.UTC(2026, 11, 1, 10, 0, 0);
  const clock: Clock & { advanceSec(sec: number): void } = {
    now: () => nowMs,
    advanceSec: (sec: number) => {
      nowMs += sec * 1000;
    },
  };
  const redis = createMemoryRedis({ clock });
  const fake = createFakeReddit({
    failFlair: options?.failFlair,
    snoovatars: options?.snoovatars,
  });

  let activeCtx: RequestContext = {
    userId: 't2_p1',
    username: 'detective_one',
    subredditId: 't5_sub1',
    subredditName: 'CaseClosed',
  };

  const app = createApiApp({
    redis,
    reddit: fake.reddit,
    clock,
    getContext: () => activeCtx,
    getPostId: () => options?.postId ?? 't3_post_today',
    getSecret: async () => TEST_SECRET,
  });

  const setUser = (userId: string, username: string) => {
    activeCtx = {
      ...activeCtx,
      userId,
      username,
    };
  };

  const getTruthCase = (date: string) =>
    generateCase({
      secret: TEST_SECRET,
      subredditId: activeCtx.subredditId,
      subredditName: activeCtx.subredditName,
      date,
    });

  return { app, redis, clock, fake, setUser, getTruthCase };
}

describe('API routes A-18..A-21 (share, leaderboard, settings, finish wiring)', () => {
  it('updates profile, leaderboard, and stats exactly once when finishing and tolerates retried/concurrent accuse', async () => {
    const { app, redis, clock, setUser, getTruthCase } = createHarness({
      snoovatars: { detective_one: 'https://example.com/snoo1.png' },
    });
    const date = '2026-12-01';
    const truth = getTruthCase(date);
    const innocent = truth.suspects.find((s) => !truth.culprits.includes(s.id))!;

    // Calling init twice only increments stats.played once
    await app.request('/api/init');
    await app.request('/api/init');
    expect(await redis.hGet(statsKey(date), 'played')).toBe('1');

    // Wrong accusation records 1 accuse stat; duplicate returns 409 without recording again
    clock.advanceSec(20);
    const wrongRes = await app.request(
      postJson('/api/accuse', {
        culpritIds: [innocent.id],
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(wrongRes.status).toBe(200);
    expect(await redis.hGet(statsKey(date), `accuse:${innocent.id}`)).toBe('1');

    const dupWrong = await app.request(
      postJson('/api/accuse', {
        culpritIds: [innocent.id],
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(dupWrong.status).toBe(409);
    expect(await redis.hGet(statsKey(date), `accuse:${innocent.id}`)).toBe('1');

    // Concurrent final accuse calls: only one succeeds in finalizing; stats/leaderboard/profile updated once
    clock.advanceSec(25);
    const keyEv = truth.evidence.find((e) => e.id === truth.keyEvidenceIds[0])!;
    const keyEvObj = truth.sceneObjects.find(
      (o) => o.kind === 'evidence' && o.evidenceId === keyEv.id,
    )!;
    await app.request(postJson('/api/inspect', { objectId: keyEvObj.id }));

    const [winA, winB] = await Promise.all([
      app.request(
        postJson('/api/accuse', {
          culpritIds: truth.culprits,
          method: truth.method,
          keyEvidenceId: keyEv.id,
        }),
      ),
      app.request(
        postJson('/api/accuse', {
          culpritIds: truth.culprits,
          method: truth.method,
          keyEvidenceId: keyEv.id,
        }),
      ),
    ]);
    expect([winA.status, winB.status].sort((a, b) => a - b)).toEqual([200, 409]);

    const winningRes = winA.status === 200 ? winA : winB;
    const losingRes = winA.status === 200 ? winB : winA;
    expect(((await losingRes.json()) as ApiErrorResponse).error.code).toBe(
      'CASE_ALREADY_FINISHED',
    );

    const winBody = (await winningRes.json()) as AccuseResponse;
    expect(winBody.result?.outcome).toBe('PERFECT');
    expect(winBody.result?.rankInSub).toBe(1);
    expect(winBody.result?.streak).toBe(1);
    expect(winBody.result?.rank).toBe('rookie');
    expect(winBody.result?.communityStats).toMatchObject({
      played: 1,
      finished: 1,
      solvedRate: 100,
      perfectCount: 1,
    });

    // Sequential retry fails with 409 CASE_ALREADY_FINISHED and does not double count
    const retryRes = await app.request(
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: truth.method,
        keyEvidenceId: keyEv.id,
      }),
    );
    expect(retryRes.status).toBe(409);
    expect(((await retryRes.json()) as ApiErrorResponse).error.code).toBe(
      'CASE_ALREADY_FINISHED',
    );

    expect(await redis.hGet(statsKey(date), 'finished')).toBe('1');
    expect(await redis.hGet(statsKey(date), 'perfect')).toBe('1');
    expect(await redis.hGet(statsKey(date), `accuse:${truth.culprits[0]!}`)).toBe('1');
    expect(await redis.zScore(leaderboardDayKey(date), 't2_p1')).toBe(
      winBody.result!.score,
    );
    expect(await redis.zScore(leaderboardWeekKey('2026-W49'), 't2_p1')).toBe(
      winBody.result!.score,
    );

    // Subsequent GET /api/init reflects updated profile, snoovatar, communityStats, and rankInSub
    const initAfter = (await (await app.request('/api/init')).json()) as InitResponse;
    expect(initAfter.user).toEqual({
      name: 'detective_one',
      snoovatarUrl: 'https://example.com/snoo1.png',
      streak: 1,
      bestStreak: 1,
      solvedCount: 1,
      perfectCount: 1,
      rank: 'rookie',
      lang: 'en',
      flairOptIn: false,
      hasPlayedBefore: true,
    });
    expect(initAfter.session.result?.rankInSub).toBe(1);
    expect(initAfter.session.result?.communityStats.finished).toBe(1);

    // Next UTC day with a second player also updates stats cleanly
    setUser('t2_p2', 'detective_two');
    await app.request('/api/init');
    expect(await redis.hGet(statsKey(date), 'played')).toBe('2');
  });

  it('excludes suspicious (< 15s) finish from day and week leaderboards while keeping streak and stats', async () => {
    const { app, redis, clock, getTruthCase } = createHarness();
    const date = '2026-12-01';
    const truth = getTruthCase(date);

    await app.request('/api/init');
    clock.advanceSec(8); // < 15s threshold

    const accRes = await app.request(
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(accRes.status).toBe(200);
    const body = (await accRes.json()) as AccuseResponse;
    expect(body.result?.flaggedFast).toBe(true);
    expect(body.result?.rankInSub).toBeNull();
    expect(body.result?.streak).toBe(1);
    expect(body.result?.communityStats.finished).toBe(1);

    expect(await redis.zScore(leaderboardDayKey(date), 't2_p1')).toBeUndefined();
    expect(await redis.zScore(leaderboardWeekKey('2026-W49'), 't2_p1')).toBeUndefined();

    const dayLb = (await (
      await app.request('/api/leaderboard?scope=day')
    ).json()) as LeaderboardResponse;
    expect(dayLb.top).toEqual([]);
    expect(dayLb.me).toBeNull();
  });

  it('handles POST /api/share preconditions, localized spoiler-free comment, single-share limit, and session.shared', async () => {
    const { app, redis, clock, fake, setUser, getTruthCase } = createHarness({
      postId: 't3_daily_1',
    });
    const date = '2026-12-01';
    const truth = getTruthCase(date);
    const culpritNames = truth.culprits.map(
      (id) => truth.suspects.find((s) => s.id === id)!.name,
    );

    // Before init -> 409 INVALID_ACTION_ORDER
    const beforeInit = await app.request(postJson('/api/share', {}));
    expect(beforeInit.status).toBe(409);
    expect(((await beforeInit.json()) as ApiErrorResponse).error.code).toBe(
      'INVALID_ACTION_ORDER',
    );

    await app.request('/api/init');

    // Before done -> 409 CASE_NOT_FINISHED
    const beforeDone = await app.request(postJson('/api/share', {}));
    expect(beforeDone.status).toBe(409);
    expect(((await beforeDone.json()) as ApiErrorResponse).error.code).toBe(
      'CASE_NOT_FINISHED',
    );

    // Extra fields rejected -> 400 BAD_REQUEST
    const badBody = await app.request(postJson('/api/share', { extra: 1 }));
    expect(badBody.status).toBe(400);
    expect(((await badBody.json()) as ApiErrorResponse).error.code).toBe(
      'BAD_REQUEST',
    );

    // Switch player 1 to Indonesian, finish case, then share
    await app.request(
      postJson('/api/settings', { lang: 'id', flairOptIn: null }),
    );
    clock.advanceSec(35);
    await app.request(
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );

    const staleShare = postJson('/api/share', {});
    staleShare.headers.set('X-Case-Date', '2026-11-30');
    const staleResponse = await app.request(staleShare);
    expect(staleResponse.status).toBe(409);
    expect((await staleResponse.json() as ApiErrorResponse).error.code).toBe('CASE_EXPIRED');
    expect(fake.calls.comments).toHaveLength(0);

    const shareRes = await app.request(postJson('/api/share', {}));
    expect(shareRes.status).toBe(200);
    const shareBody = (await shareRes.json()) as ShareResponse;
    expect(shareBody.v).toBe(1);
    expect(shareBody.commentId).toBe('t1_fake_1');
    expect(shareBody.commentUrl).toContain('t1_fake_1');

    expect(fake.calls.comments).toHaveLength(1);
    const postedText = fake.calls.comments[0]!.text;
    expect(fake.calls.comments[0]!.id).toBe('t3_daily_1');
    expect(postedText).toContain('Kasus'); // Indonesian template
    expect(postedText).toContain('detective_one'); // Player attribution
    for (const name of culpritNames) {
      expect(postedText).not.toContain(name);
    }
    expect(await redis.hGet(statsKey(date), 'shares')).toBe('1');

    // Init shows session.shared === true
    const initAfterShare = (await (
      await app.request('/api/init')
    ).json()) as InitResponse;
    expect(initAfterShare.session.shared).toBe(true);

    // Second share -> 409 ALREADY_SHARED and no extra comment
    const secondShare = await app.request(postJson('/api/share', {}));
    expect(secondShare.status).toBe(409);
    expect(((await secondShare.json()) as ApiErrorResponse).error.code).toBe(
      'ALREADY_SHARED',
    );
    expect(fake.calls.comments).toHaveLength(1);

    // Player 2 in default EN gets English comment
    setUser('t2_p2', 'detective_two');
    await app.request('/api/init');
    clock.advanceSec(40);
    await app.request(
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );
    await redis.set(postKey('t3_daily_1'), '2026-11-30');
    expect((await app.request(postJson('/api/share', {}))).status).toBe(404);
    await redis.set(dailyPostKey(date), 't3_daily_today');
    const enShare = await app.request(postJson('/api/share', {}));
    expect(enShare.status).toBe(200);
    expect(fake.calls.comments).toHaveLength(2);
    expect(fake.calls.comments[1]!.id).toBe('t3_daily_today');
    expect(fake.calls.comments[1]!.text).toContain('Case Closed');
    expect(fake.calls.comments[1]!.text).toContain('detective_two');
    for (const name of culpritNames) {
      expect(fake.calls.comments[1]!.text).not.toContain(name);
    }
  });

  it('handles POST /api/settings lang, flair on/off, re-apply on finish, and tolerates flair API errors', async () => {
    const { app, redis, clock, fake, setUser, getTruthCase } = createHarness();
    const date = '2026-12-01';
    const truth = getTruthCase(date);

    // Seed solved=14 so finishing puts player at 15 ('inspector')
    await redis.hSet(userKey('t2_p1'), {
      solved: '14',
      perfect: '3',
      streak: '4',
      best: '4',
      lastDate: '2026-11-30',
    });

    // Strict validation
    const invalidSettings = await app.request(
      postJson('/api/settings', { lang: 'fr', flairOptIn: null }),
    );
    expect(invalidSettings.status).toBe(400);
    expect(((await invalidSettings.json()) as ApiErrorResponse).error.code).toBe(
      'BAD_REQUEST',
    );

    // Enable flair + set Indonesian
    const optInRes = await app.request(
      postJson('/api/settings', { lang: 'id', flairOptIn: true }),
    );
    expect(optInRes.status).toBe(200);
    expect((await optInRes.json()) as SettingsResponse).toEqual({
      v: 1,
      ok: true,
      lang: 'id',
      flairOptIn: true,
    });
    expect(fake.calls.setFlairs).toEqual([
      {
        subredditName: 'CaseClosed',
        username: 'detective_one',
        text: 'Detective - 4d streak',
      },
    ]);

    // Finish case while opted in -> re-applies flair with updated rank + streak
    await app.request('/api/init');
    clock.advanceSec(30);
    await app.request(
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(fake.calls.setFlairs).toHaveLength(2);
    expect(fake.calls.setFlairs[1]).toEqual({
      subredditName: 'CaseClosed',
      username: 'detective_one',
      text: 'Inspector - 5d streak',
    });

    // Turn flair off -> removes flair without changing lang
    const optOutRes = await app.request(
      postJson('/api/settings', { lang: null, flairOptIn: false }),
    );
    expect(optOutRes.status).toBe(200);
    expect((await optOutRes.json()) as SettingsResponse).toEqual({
      v: 1,
      ok: true,
      lang: 'id',
      flairOptIn: false,
    });
    expect(fake.calls.removedFlairs).toEqual([
      { subredditName: 'CaseClosed', username: 'detective_one' },
    ]);

    // Flair API failure (mods disabled flair) is caught, logged, and never fails the request
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const broken = createHarness({ failFlair: true });
      const res = await broken.app.request(
        postJson('/api/settings', { lang: 'en', flairOptIn: true }),
      );
      expect(res.status).toBe(200);
      expect((await res.json()) as SettingsResponse).toEqual({
        v: 1,
        ok: true,
        lang: 'en',
        flairOptIn: true,
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }

    // Auth check on new routes
    setUser('t2_p1', 'detective_one');
    const unauthHarness = createApiApp({
      redis,
      clock,
      getContext: () => {
        throw new UnauthenticatedError();
      },
    });
    expect((await unauthHarness.request('/api/leaderboard?scope=day')).status).toBe(401);
    expect(
      (await unauthHarness.request(postJson('/api/settings', { lang: 'en', flairOptIn: null })))
        .status,
    ).toBe(401);
    expect((await unauthHarness.request(postJson('/api/share', {}))).status).toBe(401);
  });

  it('serves GET /api/leaderboard for day and week scopes with periodKey, top, and me', async () => {
    const { app, clock, setUser, getTruthCase } = createHarness();

    // Missing / invalid scope -> 400 BAD_REQUEST
    const missingScope = await app.request('/api/leaderboard');
    expect(missingScope.status).toBe(400);
    expect(((await missingScope.json()) as ApiErrorResponse).error.code).toBe(
      'BAD_REQUEST',
    );
    const badScope = await app.request('/api/leaderboard?scope=month');
    expect(badScope.status).toBe(400);

    // Day 1 (2026-12-01, W49): player 1 finishes
    const day1Truth = getTruthCase('2026-12-01');
    await app.request('/api/init');
    clock.advanceSec(40);
    await app.request(
      postJson('/api/accuse', {
        culpritIds: day1Truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );

    // Player 2 finishes faster on Day 1 -> higher score
    setUser('t2_p2', 'detective_two');
    await app.request('/api/init');
    clock.advanceSec(20);
    await app.request(
      postJson('/api/accuse', {
        culpritIds: day1Truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );

    // Advance to Day 2 (2026-12-02, same W49) and player 1 finishes again
    clock.advanceSec(24 * 60 * 60);
    setUser('t2_p1', 'detective_one');
    const day2Truth = getTruthCase('2026-12-02');
    await app.request('/api/init');
    clock.advanceSec(25);
    await app.request(
      postJson('/api/accuse', {
        culpritIds: day2Truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );

    const dayLb = (await (
      await app.request('/api/leaderboard?scope=day')
    ).json()) as LeaderboardResponse;
    expect(dayLb.v).toBe(1);
    expect(dayLb.scope).toBe('day');
    expect(dayLb.periodKey).toBe('2026-12-02');
    expect(dayLb.top).toHaveLength(1);
    expect(dayLb.top[0]).toMatchObject({
      rank: 1,
      username: 'detective_one',
      elapsedSec: 25,
      streak: 2,
      isCurrentUser: true,
    });
    expect(dayLb.me).toEqual(dayLb.top[0]);

    const weekLb = (await (
      await app.request('/api/leaderboard?scope=week')
    ).json()) as LeaderboardResponse;
    expect(weekLb.v).toBe(1);
    expect(weekLb.scope).toBe('week');
    expect(weekLb.periodKey).toBe('2026-W49');
    expect(weekLb.top).toHaveLength(2);
    expect(weekLb.top[0]).toMatchObject({
      rank: 1,
      username: 'detective_one',
      elapsedSec: null,
      isCurrentUser: true,
    });
    expect(weekLb.top[1]).toMatchObject({
      rank: 2,
      username: 'detective_two',
      elapsedSec: null,
      isCurrentUser: false,
    });
    expect(weekLb.me).toEqual(weekLb.top[0]);
  });
});

describe('Player menu and daily campaign', () => {
  it('reads only the authenticated player without starting a case', async () => {
    const { app, redis, setUser } = createHarness();
    const response = await app.request('/api/player?userId=t2_other');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({
      name: 'detective_one', rank: 'rookie', nextRank: { rank: 'detective', minSolved: 5 },
    });
    expect(await redis.hGet(statsKey('2026-12-01'), 'played')).toBeUndefined();
    setUser('t2_other', 'detective_two');
    expect(await (await app.request('/api/player')).json()).toMatchObject({ name: 'detective_two', solved: 0 });
    const anonymous = createApiApp({ redis, getContext: () => { throw new UnauthenticatedError(); } });
    expect((await anonymous.request('/api/player')).status).toBe(401);
  });

  it('keeps advancing after 20 cases and refuses actions from an earlier case', async () => {
    const { app, clock, getTruthCase } = createHarness();
    for (let day = 0; day < 42; day++) {
      const hub = async () => await (await app.request('/api/player')).json() as PlayerHubResponse;
      const before = await hub();
      expect(before.solved).toBe(day);
      expect(before.calendar.at(-1)?.status).toBe('UNPLAYED');
      await app.request('/api/init');
      clock.advanceSec(25);
      const truth = getTruthCase(before.today);
      const body = { culpritIds: truth.culprits, method: null, keyEvidenceId: null };
      const incorrectDate = postJson('/api/accuse', body);
      incorrectDate.headers.set('X-Case-Date', '2026-11-30');
      expect((await app.request(incorrectDate)).status).toBe(409);
      const staleChallenge = postJson('/api/refute', { statementId: 'st_0', evidenceId: 'ev_0' });
      staleChallenge.headers.set('X-Case-Date', '2026-11-30');
      const rejected = await app.request(staleChallenge);
      expect(rejected.status).toBe(409);
      expect((await rejected.json() as ApiErrorResponse).error.code).toBe('CASE_EXPIRED');
      expect((await app.request(postJson('/api/accuse', body))).status).toBe(200);
      const done = await hub();
      expect(done).toMatchObject({ solved: day + 1, streak: day + 1 });
      if (day === 4) expect(done.nextRank).toEqual({ rank: 'inspector', minSolved: 15 });
      if (day === 19) expect(done.nextRank).toEqual({ rank: 'chief_detective', minSolved: 40 });
      if (day >= 39) expect(done).toMatchObject({ rank: 'chief_detective', nextRank: null });
      expect(done.calendar.at(-1)?.status).toBe('CASE_CLOSED');
      clock.advanceSec(86_400 - 25);
    }
  });
});
describe('detective avatars', () => {
  it('stores the chosen avatar and updates existing daily and weekly standings', async () => {
    const { app, clock, setUser, getTruthCase } = createHarness();
    const choose = (data: unknown) => app.request(postJson('/api/player/avatar', data));
    const player = async () => await (await app.request('/api/player')).json() as PlayerHubResponse;

    expect((await player()).avatarId).toBe('arga');
    expect((await choose({ avatarId: 'unknown' })).status).toBe(400);
    expect((await choose({ avatarId: 'nara', userId: 't2_other' })).status).toBe(400);
    expect(await (await choose({ avatarId: 'nara' })).json()).toEqual({ v: 1, avatarId: 'nara' });
    const me = await player();
    expect(me.avatarId).toBe('nara');

    await app.request('/api/init');
    clock.advanceSec(25);
    const solve = await app.request(postJson('/api/accuse', {
      culpritIds: getTruthCase(me.today).culprits, method: null, keyEvidenceId: null,
    }));
    expect(solve.status).toBe(200);
    expect((await player()).avatarId).toBe('nara');
    const dayBefore = await (await app.request('/api/leaderboard?scope=day')).json() as LeaderboardResponse;
    expect(dayBefore.me).toMatchObject({ rank: 1, avatarId: 'nara' });
    expect((await choose({ avatarId: 'amara' })).status).toBe(200);

    setUser('t2_other', 'other_detective');
    expect((await player()).avatarId).toBe('arga');
    for (const scope of ['day', 'week']) {
      const ranks = await (await app.request('/api/leaderboard?scope=' + scope)).json() as LeaderboardResponse;
      expect(ranks.top[0]).toMatchObject({
        rank: 1, username: 'detective_one', avatarId: 'amara', score: dayBefore.me?.score, isCurrentUser: false,
      });
      expect(ranks.me).toBeNull();
    }
  });

  it('requires an authenticated player to change avatars', async () => {
    const app = createApiApp({ redis: createMemoryRedis(), getContext: () => { throw new UnauthenticatedError(); } });
    const response = await app.request(postJson('/api/player/avatar', { avatarId: 'elias' }));
    expect(response.status).toBe(401);
  });
});
