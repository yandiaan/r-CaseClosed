import { describe, expect, it } from 'vitest';
import { createApiApp } from '../../src/server/api/app';
import { generateCase } from '../../src/server/core/caseGenerator';
import type { SessionRecord } from '../../src/server/core/engine';
import { isoWeek, parseUtcDateMs } from '../../src/server/core/progression';
import type { Case } from '../../src/server/core/types';
import type { RequestContext } from '../../src/server/devvit/context';
import type {
  DailyPostRedditClient,
  SubmitDailyPostOptions,
} from '../../src/server/scheduler/dailyPost';
import type {
  DailyRecapRedditClient,
  SubmitRecapCommentOptions,
} from '../../src/server/scheduler/dailyRecap';
import {
  createSchedulerApp,
  DAILY_POST_SCHEDULER_PATH,
  DAILY_RECAP_SCHEDULER_PATH,
} from '../../src/server/scheduler/routes';
import type { Clock } from '../../src/server/storage/clock';
import { postKey } from '../../src/server/storage/keys';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import { createSessionStore } from '../../src/server/storage/sessionStore';
import type {
  AccuseResponse,
  ApiErrorResponse,
  InitResponse,
  LeaderboardResponse,
  PlayerHubResponse,
} from '../../src/shared/types/api';

const TEST_SECRET = 'multiday-test-secret';
const TEST_SUBREDDIT_ID = 't5_caseclosed_multiday';
const TEST_SUBREDDIT_NAME = 'CaseClosed';

const TEST_CTX: RequestContext = {
  userId: 't2_detective_daily',
  username: 'detective_daily',
  subredditId: TEST_SUBREDDIT_ID,
  subredditName: TEST_SUBREDDIT_NAME,
};

interface MutableClock extends Clock {
  set(ms: number): void;
  advanceSec(sec: number): void;
}

function createMutableClock(initialMs: number): MutableClock {
  let current = initialMs;
  return {
    now: () => current,
    set(ms: number) {
      current = ms;
    },
    advanceSec(sec: number) {
      current += sec * 1000;
    },
  };
}

function postJson(
  path: string,
  body: unknown,
  headers?: Record<string, string>,
): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function createFakeSchedulerReddit(): {
  client: DailyPostRedditClient & DailyRecapRedditClient;
  posts: Array<{ id: string; opts: SubmitDailyPostOptions }>;
  recaps: Array<{
    id: string;
    postId: string;
    text: string;
    pinned: boolean;
  }>;
} {
  let postSeq = 0;
  let commentSeq = 0;
  const posts: Array<{ id: string; opts: SubmitDailyPostOptions }> = [];
  const recaps: Array<{
    id: string;
    postId: string;
    text: string;
    pinned: boolean;
  }> = [];

  const client: DailyPostRedditClient & DailyRecapRedditClient = {
    async submitCustomPost(opts) {
      postSeq += 1;
      const id = `t3_daily_${postSeq}`;
      posts.push({ id, opts });
      return {
        id,
        url: `https://www.reddit.com/r/${opts.subredditName}/comments/daily_${postSeq}/`,
      };
    },
    async submitComment(opts: SubmitRecapCommentOptions) {
      commentSeq += 1;
      const id = `t1_recap_${commentSeq}`;
      const record = {
        id,
        postId: opts.id,
        text: 'text' in opts ? opts.text : '',
        pinned: false,
      };
      recaps.push(record);
      return {
        id,
        async distinguish(makeSticky?: boolean) {
          record.pinned = Boolean(makeSticky);
        },
      };
    },
  };

  return { client, posts, recaps };
}

function createMultiDayHarness(initialMs: number) {
  const clock = createMutableClock(initialMs);
  const redis = createMemoryRedis({ clock });
  const sessionStore = createSessionStore<SessionRecord>(redis, { clock });
  const schedulerReddit = createFakeSchedulerReddit();

  const apiApp = createApiApp({
    redis,
    clock,
    getContext: () => TEST_CTX,
    getSecret: async () => TEST_SECRET,
  });

  const schedulerApp = createSchedulerApp({
    redis,
    clock,
    reddit: schedulerReddit.client,
    recapReddit: schedulerReddit.client,
    getSubredditContext: () => ({
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
    }),
    getSecret: async () => TEST_SECRET,
  });

  const getTruthCase = (date: string): Case =>
    generateCase({
      secret: TEST_SECRET,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      date,
    });

  return {
    apiApp,
    schedulerApp,
    redis,
    sessionStore,
    clock,
    schedulerReddit,
    getTruthCase,
  };
}

/**
 * Play a full daily session to a solved result (`CASE_CLOSED` or `PERFECT`)
 * after advancing past the 15s fast-solve threshold so it is leaderboard-eligible.
 */
async function playDayToWin(
  apiApp: ReturnType<typeof createApiApp>,
  clock: MutableClock,
  truth: Case,
  options?: { perfect?: boolean },
): Promise<{ initBody: InitResponse; accuseBody: AccuseResponse }> {
  const initRes = await apiApp.request('/api/init');
  expect(initRes.status).toBe(200);
  const initBody = (await initRes.json()) as InitResponse;

  // Inspect key evidence and interrogate the speaker of its refuted statement
  const keyEvId = truth.keyEvidenceIds[0]!;
  const keyEv = truth.evidence.find((e) => e.id === keyEvId)!;
  const keyEvObj = truth.sceneObjects.find(
    (o) => o.kind === 'evidence' && o.evidenceId === keyEv.id,
  )!;

  clock.advanceSec(10);
  const inspectRes = await apiApp.request(
    postJson('/api/inspect', { objectId: keyEvObj.id }),
  );
  expect(inspectRes.status).toBe(200);

  if (keyEv.refutes) {
    const stmt = truth.statements.find((s) => s.id === keyEv.refutes)!;
    clock.advanceSec(10);
    const askRes = await apiApp.request(
      postJson('/api/ask', { suspectId: stmt.by }),
    );
    expect(askRes.status).toBe(200);

    clock.advanceSec(10);
    const refuteRes = await apiApp.request(
      postJson('/api/refute', {
        statementId: stmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(refuteRes.status).toBe(200);
  } else {
    clock.advanceSec(20);
  }

  clock.advanceSec(10);
  const accuseRes = await apiApp.request(
    postJson('/api/accuse', {
      culpritIds: truth.culprits,
      method: options?.perfect ? truth.method : null,
      keyEvidenceId: options?.perfect ? keyEv.id : null,
    }),
  );
  expect(accuseRes.status).toBe(200);
  const accuseBody = (await accuseRes.json()) as AccuseResponse;
  expect(accuseBody.correct).toBe(true);
  expect(accuseBody.result).not.toBeNull();

  return { initBody, accuseBody };
}

/**
 * Play a daily session to `COLD_CASE` by submitting 3 distinct wrong accusations.
 * Works for both 1-culprit and 2-culprit cases without triggering `DUPLICATE_ACCUSATION`.
 */
async function playDayToColdCase(
  apiApp: ReturnType<typeof createApiApp>,
  clock: MutableClock,
  truth: Case,
): Promise<AccuseResponse> {
  const initRes = await apiApp.request('/api/init');
  expect(initRes.status).toBe(200);

  const culpritSet = new Set(truth.culprits);
  const wrongCombos: string[][] = [];
  if (truth.twist.culpritCount === 1) {
    for (const s of truth.suspects) {
      if (!culpritSet.has(s.id)) {
        wrongCombos.push([s.id]);
      }
    }
  } else {
    const ids = truth.suspects.map((s) => s.id);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const pair = [ids[i]!, ids[j]!];
        const isExactCulprits =
          pair.length === culpritSet.size &&
          pair.every((id) => culpritSet.has(id));
        if (!isExactCulprits) {
          wrongCombos.push(pair);
        }
      }
    }
  }

  expect(wrongCombos.length).toBeGreaterThanOrEqual(3);

  let lastBody: AccuseResponse | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    clock.advanceSec(10);
    const res = await apiApp.request(
      postJson('/api/accuse', {
        culpritIds: wrongCombos[attempt]!,
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(res.status).toBe(200);
    lastBody = (await res.json()) as AccuseResponse;
  }

  expect(lastBody).not.toBeNull();
  expect(lastBody!.triesLeft).toBe(0);
  expect(lastBody!.result?.outcome).toBe('COLD_CASE');
  return lastBody!;
}

describe('A-23 multi-day progression, weekly leaderboard, scheduler & UTC rollover', () => {
  it('simulates 7 consecutive UTC dates across month, year, and ISO week boundaries', async () => {
    // 2026-12-29 (Tue) .. 2027-01-03 (Sun) are ISO week 2026-W53;
    // 2027-01-04 (Mon) starts ISO week 2027-W01.
    const dates = [
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
    ] as const;

    expect(isoWeek('2026-12-29')).toBe('2026-W53');
    expect(isoWeek('2027-01-03')).toBe('2026-W53');
    expect(isoWeek('2027-01-04')).toBe('2027-W01');

    const { apiApp, schedulerApp, redis, clock, schedulerReddit, getTruthCase } =
      createMultiDayHarness(parseUtcDateMs(dates[0]));

    const seenCaseNos = new Set<number>();
    const seenCaseFingerprints = new Set<string>();
    const postIdByDate = new Map<string, string>();
    const dailyScores = new Map<string, number>();
    const weekTotals = new Map<string, number>();

    for (let i = 0; i < dates.length; i++) {
      const date = dates[i]!;
      const midnightMs = parseUtcDateMs(date);

      // 1. 00:00:00Z — daily-post scheduler creates exactly one post per day (idempotent on retry)
      clock.set(midnightMs);
      const postRes1 = await schedulerApp.request(DAILY_POST_SCHEDULER_PATH, {
        method: 'POST',
      });
      expect(postRes1.status).toBe(200);
      const postBody1 = (await postRes1.json()) as {
        status: string;
        created: boolean;
        date: string;
        postId: string | null;
      };
      expect(postBody1.status).toBe('ok');
      expect(postBody1.created).toBe(true);
      expect(postBody1.date).toBe(date);
      expect(postBody1.postId).toBeTruthy();
      postIdByDate.set(date, postBody1.postId!);
      expect(await redis.get(postKey(postBody1.postId!))).toBe(date);

      const postRes2 = await schedulerApp.request(DAILY_POST_SCHEDULER_PATH, {
        method: 'POST',
      });
      expect(postRes2.status).toBe(200);
      const postBody2 = (await postRes2.json()) as {
        created: boolean;
        date: string;
        postId: string | null;
      };
      expect(postBody2.created).toBe(false);
      expect(postBody2.date).toBe(date);
      expect(postBody2.postId).toBe(postBody1.postId);

      // 2. 00:05:00Z — daily-recap scheduler reads the previous UTC day
      clock.set(midnightMs + 5 * 60 * 1000);
      const recapRes = await schedulerApp.request(DAILY_RECAP_SCHEDULER_PATH, {
        method: 'POST',
      });
      expect(recapRes.status).toBe(200);
      const recapBody = (await recapRes.json()) as {
        status: string;
        posted: boolean;
        skippedReason?: string;
        date: string;
        postId: string | null;
        commentId: string | null;
      };

      if (i === 0) {
        expect(recapBody.posted).toBe(false);
        expect(recapBody.skippedReason).toBe('no_post');
        expect(recapBody.date).toBe('2026-12-28');
      } else {
        const prevDate = dates[i - 1]!;
        const prevTruth = getTruthCase(prevDate);
        expect(recapBody.posted).toBe(true);
        expect(recapBody.date).toBe(prevDate);
        expect(recapBody.postId).toBe(postIdByDate.get(prevDate));
        expect(recapBody.commentId).toBeTruthy();

        const postedRecap = schedulerReddit.recaps.find(
          (r) => r.id === recapBody.commentId,
        );
        expect(postedRecap).toBeDefined();
        expect(postedRecap!.postId).toBe(postIdByDate.get(prevDate));
        expect(postedRecap!.pinned).toBe(true);
        expect(postedRecap!.text).toContain(`Case #${prevTruth.caseNo}`);
        expect(postedRecap!.text).toContain(TEST_CTX.username!);

        // Retrying daily-recap for the same day is idempotent
        const recapRetry = await schedulerApp.request(
          DAILY_RECAP_SCHEDULER_PATH,
          { method: 'POST' },
        );
        expect(await recapRetry.json()).toMatchObject({
          posted: false,
          skippedReason: 'already_posted',
          date: prevDate,
          commentId: recapBody.commentId,
        });
      }

      // 3. 10:00:00Z — player initializes and solves today's case
      clock.set(midnightMs + 10 * 60 * 60 * 1000);
      const truth = getTruthCase(date);
      const { initBody, accuseBody } = await playDayToWin(apiApp, clock, truth, {
        perfect: i % 2 === 0,
      });

      // New case every day (distinct caseNo, date, and generated case identity)
      expect(initBody.case.date).toBe(date);
      expect(seenCaseNos.has(initBody.case.caseNo)).toBe(false);
      seenCaseNos.add(initBody.case.caseNo);
      const fingerprint = `${initBody.case.date}:${initBody.case.caseNo}:${initBody.case.theme.id}:${initBody.case.suspects.map((s) => s.name).join(',')}`;
      expect(seenCaseFingerprints.has(fingerprint)).toBe(false);
      seenCaseFingerprints.add(fingerprint);

      // Streak increments daily across month/year/week boundaries
      const expectedStreak = i + 1;
      expect(accuseBody.result?.streak).toBe(expectedStreak);
      expect(accuseBody.result?.rank).toBe(
        expectedStreak >= 5 ? 'detective' : 'rookie',
      );
      expect(accuseBody.result?.flaggedFast).toBe(false);
      expect(accuseBody.result?.score).toBeGreaterThan(0);

      const dayScore = accuseBody.result!.score;
      dailyScores.set(date, dayScore);
      const weekKey = isoWeek(date);
      weekTotals.set(weekKey, (weekTotals.get(weekKey) ?? 0) + dayScore);

      // Daily leaderboard matches today's score
      const dayLbRes = await apiApp.request('/api/leaderboard?scope=day');
      expect(dayLbRes.status).toBe(200);
      const dayLb = (await dayLbRes.json()) as LeaderboardResponse;
      expect(dayLb.periodKey).toBe(date);
      expect(dayLb.me).toMatchObject({
        rank: 1,
        username: TEST_CTX.username,
        score: dayScore,
        streak: expectedStreak,
        isCurrentUser: true,
      });

      // Weekly leaderboard aggregates within each ISO week and resets on 2027-01-04 (2027-W01)
      const weekLbRes = await apiApp.request('/api/leaderboard?scope=week');
      expect(weekLbRes.status).toBe(200);
      const weekLb = (await weekLbRes.json()) as LeaderboardResponse;
      expect(weekLb.periodKey).toBe(weekKey);
      expect(weekLb.top).toHaveLength(1);
      expect(weekLb.me).toMatchObject({
        rank: 1,
        username: TEST_CTX.username,
        score: weekTotals.get(weekKey),
        elapsedSec: null,
        streak: expectedStreak,
        isCurrentUser: true,
      });
    }

    // Verify 7 distinct cases and exactly 7 daily posts created (1 per day)
    expect(seenCaseNos.size).toBe(7);
    expect(schedulerReddit.posts).toHaveLength(7);

    // Verify ISO week 2027-W01 reset cleanly (only 2027-01-04 score, not 2026-W53 sum)
    const w53Total = weekTotals.get('2026-W53')!;
    const w01Total = weekTotals.get('2027-W01')!;
    expect(w53Total).toBeGreaterThan(w01Total);
    expect(w01Total).toBe(dailyScores.get('2027-01-04'));

    // Verify GET /api/player on day 7 reflects all 7 consecutive days
    const playerRes = await apiApp.request('/api/player');
    expect(playerRes.status).toBe(200);
    const player = (await playerRes.json()) as PlayerHubResponse;
    expect(player.today).toBe('2027-01-04');
    expect(player.streak).toBe(7);
    expect(player.bestStreak).toBe(7);
    expect(player.solved).toBe(7);
    expect(player.rank).toBe('detective');
    expect(player.calendar.map((entry) => entry.date)).toEqual([...dates]);
    expect(
      player.calendar.every(
        (entry) =>
          entry.status === 'PERFECT' || entry.status === 'CASE_CLOSED',
      ),
    ).toBe(true);

    // 00:05:00Z on 2027-01-05 — recap posts for day 7 (2027-01-04)
    clock.set(parseUtcDateMs('2027-01-05') + 5 * 60 * 1000);
    const finalRecapRes = await schedulerApp.request(
      DAILY_RECAP_SCHEDULER_PATH,
      { method: 'POST' },
    );
    expect(finalRecapRes.status).toBe(200);
    expect(await finalRecapRes.json()).toMatchObject({
      posted: true,
      date: '2027-01-04',
      postId: postIdByDate.get('2027-01-04'),
    });
    expect(schedulerReddit.recaps).toHaveLength(7);
  });

  it('resets streak to 1 after a skipped UTC day while preserving bestStreak', async () => {
    const { apiApp, clock, getTruthCase } = createMultiDayHarness(
      Date.UTC(2026, 11, 29, 10, 0, 0), // 2026-12-29
    );

    // Day 1: 2026-12-29 -> streak 1
    const day1 = await playDayToWin(apiApp, clock, getTruthCase('2026-12-29'));
    expect(day1.accuseBody.result?.streak).toBe(1);

    // Day 2: 2026-12-30 -> streak 2
    clock.set(Date.UTC(2026, 11, 30, 10, 0, 0));
    const day2 = await playDayToWin(apiApp, clock, getTruthCase('2026-12-30'));
    expect(day2.accuseBody.result?.streak).toBe(2);

    // Skip 2026-12-31 completely, resume on 2027-01-01 -> streak resets to 1
    clock.set(Date.UTC(2027, 0, 1, 10, 0, 0));
    const day4 = await playDayToWin(apiApp, clock, getTruthCase('2027-01-01'));
    expect(day4.accuseBody.result?.streak).toBe(1);

    const player = (await (
      await apiApp.request('/api/player')
    ).json()) as PlayerHubResponse;
    expect(player.streak).toBe(1);
    expect(player.bestStreak).toBe(2);
    expect(player.solved).toBe(3);

    const calByDate = new Map(player.calendar.map((c) => [c.date, c.status]));
    expect(calByDate.get('2026-12-29')).toBe('CASE_CLOSED');
    expect(calByDate.get('2026-12-30')).toBe('CASE_CLOSED');
    expect(calByDate.get('2026-12-31')).toBe('UNPLAYED');
    expect(calByDate.get('2027-01-01')).toBe('CASE_CLOSED');
  });

  it('still increments streak on a COLD_CASE day (PRD 2.4) without incrementing solved or leaderboard', async () => {
    const { apiApp, clock, getTruthCase } = createMultiDayHarness(
      Date.UTC(2026, 11, 29, 10, 0, 0), // 2026-12-29
    );

    // Day 1: solved -> streak 1, solved 1
    const day1 = await playDayToWin(apiApp, clock, getTruthCase('2026-12-29'));
    expect(day1.accuseBody.result?.streak).toBe(1);

    // Day 2: COLD_CASE (3 wrong accusations) -> streak 2, score 0, not on daily leaderboard
    clock.set(Date.UTC(2026, 11, 30, 10, 0, 0));
    const day2Cold = await playDayToColdCase(
      apiApp,
      clock,
      getTruthCase('2026-12-30'),
    );
    expect(day2Cold.result?.outcome).toBe('COLD_CASE');
    expect(day2Cold.result?.score).toBe(0);
    expect(day2Cold.result?.rankInSub).toBeNull();
    expect(day2Cold.result?.streak).toBe(2);

    const day2Lb = (await (
      await apiApp.request('/api/leaderboard?scope=day')
    ).json()) as LeaderboardResponse;
    expect(day2Lb.me).toBeNull();
    expect(day2Lb.top).toHaveLength(0);

    // Day 3: solved -> streak continues to 3, solved becomes 2
    clock.set(Date.UTC(2026, 11, 31, 10, 0, 0));
    const day3 = await playDayToWin(apiApp, clock, getTruthCase('2026-12-31'));
    expect(day3.accuseBody.result?.streak).toBe(3);

    const player = (await (
      await apiApp.request('/api/player')
    ).json()) as PlayerHubResponse;
    expect(player.streak).toBe(3);
    expect(player.bestStreak).toBe(3);
    expect(player.solved).toBe(2);

    const calByDate = new Map(player.calendar.map((c) => [c.date, c.status]));
    expect(calByDate.get('2026-12-29')).toBe('CASE_CLOSED');
    expect(calByDate.get('2026-12-30')).toBe('COLD_CASE');
    expect(calByDate.get('2026-12-31')).toBe('CASE_CLOSED');
  });

  it('handles UTC midnight rollover mid-game (23:59:50Z -> 00:00:05Z) without corrupting either date', async () => {
    const day1 = '2026-12-31';
    const day2 = '2027-01-01';
    const { apiApp, sessionStore, clock, getTruthCase } = createMultiDayHarness(
      Date.UTC(2026, 11, 31, 23, 59, 50), // 2026-12-31T23:59:50Z
    );

    const day1Truth = getTruthCase(day1);
    const day2Truth = getTruthCase(day2);

    // Start Day 1 session at 23:59:50Z and record real in-progress actions before midnight
    const initDay1Res = await apiApp.request('/api/init');
    expect(initDay1Res.status).toBe(200);
    const initDay1 = (await initDay1Res.json()) as InitResponse;
    expect(initDay1.case.date).toBe(day1);

    const keyEv = day1Truth.evidence.find(
      (e) => e.id === day1Truth.keyEvidenceIds[0]!,
    )!;
    const keyEvObj = day1Truth.sceneObjects.find(
      (o) => o.kind === 'evidence' && o.evidenceId === keyEv.id,
    )!;
    const targetStmt = day1Truth.statements.find(
      (s) => s.id === (keyEv.refutes ?? day1Truth.statements[0]!.id),
    )!;

    clock.advanceSec(5); // 23:59:55Z
    expect(
      (
        await apiApp.request(
          postJson('/api/inspect', { objectId: keyEvObj.id }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await apiApp.request(
          postJson('/api/ask', { suspectId: targetStmt.by }),
        )
      ).status,
    ).toBe(200);

    const day1SessionBeforeRollover = await sessionStore.get(
      day1,
      TEST_CTX.userId,
    );
    expect(day1SessionBeforeRollover).not.toBeNull();

    // Advance across UTC midnight to 2027-01-01T00:00:05Z
    clock.set(Date.UTC(2027, 0, 1, 0, 0, 5));

    // Documented rollover behaviour per endpoint BEFORE calling GET /api/init on day2:
    // - inspect / ask / refute (no x-case-date header support): route resolves today's
    //   date (day2), finds no `sess:2027-01-01:{userId}` -> 409 INVALID_ACTION_ORDER.
    const inspectAfterRollover = await apiApp.request(
      postJson('/api/inspect', { objectId: day1Truth.sceneObjects[0]!.id }),
    );
    expect(inspectAfterRollover.status).toBe(409);
    expect(
      ((await inspectAfterRollover.json()) as ApiErrorResponse).error.code,
    ).toBe('INVALID_ACTION_ORDER');

    const askAfterRollover = await apiApp.request(
      postJson('/api/ask', { suspectId: day1Truth.suspects[0]!.id }),
    );
    expect(askAfterRollover.status).toBe(409);
    expect(
      ((await askAfterRollover.json()) as ApiErrorResponse).error.code,
    ).toBe('INVALID_ACTION_ORDER');

    const refuteAfterRollover = await apiApp.request(
      postJson('/api/refute', {
        statementId: targetStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(refuteAfterRollover.status).toBe(409);
    expect(
      ((await refuteAfterRollover.json()) as ApiErrorResponse).error.code,
    ).toBe('INVALID_ACTION_ORDER');

    // - accuse WITHOUT x-case-date header: no session for day2 -> 409 INVALID_ACTION_ORDER.
    const accuseNoHeader = await apiApp.request(
      postJson('/api/accuse', {
        culpritIds: day1Truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(accuseNoHeader.status).toBe(409);
    expect(
      ((await accuseNoHeader.json()) as ApiErrorResponse).error.code,
    ).toBe('INVALID_ACTION_ORDER');

    // - accuse WITH stale x-case-date header (day1): checked before session lookup -> 409 CASE_EXPIRED.
    const accuseStaleHeader = await apiApp.request(
      postJson(
        '/api/accuse',
        {
          culpritIds: day1Truth.culprits,
          method: null,
          keyEvidenceId: null,
        },
        { 'x-case-date': day1 },
      ),
    );
    expect(accuseStaleHeader.status).toBe(409);
    expect(
      ((await accuseStaleHeader.json()) as ApiErrorResponse).error.code,
    ).toBe('CASE_EXPIRED');

    // Verify no session corruption on either date
    expect(await sessionStore.get(day1, TEST_CTX.userId)).toEqual(
      day1SessionBeforeRollover,
    );
    expect(await sessionStore.get(day2, TEST_CTX.userId)).toBeNull();

    // GET /api/player shows day1 IN_PROGRESS and day2 UNPLAYED
    const playerBeforeDay2Init = (await (
      await apiApp.request('/api/player')
    ).json()) as PlayerHubResponse;
    expect(playerBeforeDay2Init.today).toBe(day2);
    expect(playerBeforeDay2Init.todayScore).toBeNull();
    const calBefore = new Map(
      playerBeforeDay2Init.calendar.map((entry) => [entry.date, entry.status]),
    );
    expect(calBefore.get(day1)).toBe('IN_PROGRESS');
    expect(calBefore.get(day2)).toBe('UNPLAYED');

    // Initialize day2 at 00:00:10Z -> fresh session, day1 remains untouched
    clock.set(Date.UTC(2027, 0, 1, 0, 0, 10));
    const initDay2Res = await apiApp.request('/api/init');
    expect(initDay2Res.status).toBe(200);
    const initDay2 = (await initDay2Res.json()) as InitResponse;
    expect(initDay2.case.date).toBe(day2);
    expect(initDay2.session.done).toBe(false);
    expect(initDay2.session.inspectedObjectIds).toEqual([]);
    expect(initDay2.session.askedSuspectIds).toEqual([]);

    // Even after day2 session exists, stale x-case-date still returns 409 CASE_EXPIRED
    // and does not consume day2 tries
    clock.advanceSec(20);
    const staleAfterInit = await apiApp.request(
      postJson(
        '/api/accuse',
        {
          culpritIds: day2Truth.culprits,
          method: null,
          keyEvidenceId: null,
        },
        { 'x-case-date': day1 },
      ),
    );
    expect(staleAfterInit.status).toBe(409);
    expect(
      ((await staleAfterInit.json()) as ApiErrorResponse).error.code,
    ).toBe('CASE_EXPIRED');

    // Accuse with matching x-case-date for day2 succeeds
    const validDay2Accuse = await apiApp.request(
      postJson(
        '/api/accuse',
        {
          culpritIds: day2Truth.culprits,
          method: null,
          keyEvidenceId: null,
        },
        { 'x-case-date': day2 },
      ),
    );
    expect(validDay2Accuse.status).toBe(200);
    const validDay2Body = (await validDay2Accuse.json()) as AccuseResponse;
    expect(validDay2Body.correct).toBe(true);
    expect(validDay2Body.triesLeft).toBe(3);
    expect(validDay2Body.result?.outcome).toBe('CASE_CLOSED');

    // Verify day1 session is still completely uncorrupted and day2 is finished
    const day1Stored = await sessionStore.get(day1, TEST_CTX.userId);
    expect(day1Stored).not.toBeNull();
    expect(day1Stored!.done).toBe(false);
    expect(day1Stored!.inspectedObjectIds).toEqual([keyEvObj.id]);
    expect(day1Stored!.askedSuspectIds).toEqual([targetStmt.by]);
    expect(day1Stored!.triesLeft).toBe(3);

    const playerAfterDay2 = (await (
      await apiApp.request('/api/player')
    ).json()) as PlayerHubResponse;
    const calAfter = new Map(
      playerAfterDay2.calendar.map((entry) => [entry.date, entry.status]),
    );
    expect(calAfter.get(day1)).toBe('IN_PROGRESS');
    expect(calAfter.get(day2)).toBe('CASE_CLOSED');
    expect(playerAfterDay2.todayScore).toBe(validDay2Body.result?.score);
  });
});
