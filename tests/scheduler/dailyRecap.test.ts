import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDailyRecapText,
  createDailyRecap,
  dailyRecapKey,
  findMostWronglyAccused,
  yesterdayUtc,
  type DailyRecapRedditClient,
  type SubmitRecapCommentOptions,
} from '../../src/server/scheduler/dailyRecap';
import {
  createSchedulerApp,
  DAILY_RECAP_SCHEDULER_PATH,
} from '../../src/server/scheduler/routes';
import { createCaseStore } from '../../src/server/storage/caseStore';
import { createFixedClock } from '../../src/server/storage/clock';
import { dailyPostKey } from '../../src/server/storage/keys';
import { createLeaderboardStore } from '../../src/server/storage/leaderboardStore';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import { createStatsStore } from '../../src/server/storage/statsStore';

const TEST_SECRET = 'test-daily-recap-secret';
const TEST_SUBREDDIT_ID = 't5_caseclosed';
const TEST_SUBREDDIT_NAME = 'CaseClosedTest';

interface FakeCommentCall {
  options: SubmitRecapCommentOptions;
  commentId: string;
  distinguishCalls: Array<boolean | undefined>;
}

interface FakeRecapRedditHarness {
  client: DailyRecapRedditClient;
  calls: FakeCommentCall[];
  failNextSubmit(error: Error): void;
}

function createFakeRecapReddit(): FakeRecapRedditHarness {
  const calls: FakeCommentCall[] = [];
  let seq = 0;
  let nextSubmitError: Error | null = null;

  return {
    calls,
    failNextSubmit(error: Error) {
      nextSubmitError = error;
    },
    client: {
      async submitComment(options: SubmitRecapCommentOptions) {
        if (nextSubmitError) {
          const err = nextSubmitError;
          nextSubmitError = null;
          throw err;
        }
        seq += 1;
        const commentId = `t1_recap_${seq}`;
        const record: FakeCommentCall = {
          options,
          commentId,
          distinguishCalls: [],
        };
        calls.push(record);
        return {
          id: commentId,
          async distinguish(makeSticky?: boolean) {
            record.distinguishCalls.push(makeSticky);
          },
        };
      },
    },
  };
}

function createTestCaseStore() {
  return createCaseStore({
    getSecret: async () => TEST_SECRET,
  });
}

describe('scheduler/dailyRecap', () => {
  it('computes yesterday UTC date across midnight and year boundaries', () => {
    expect(
      yesterdayUtc(createFixedClock(new Date('2026-12-02T00:05:00.000Z'))),
    ).toBe('2026-12-01');
    expect(
      yesterdayUtc(createFixedClock(new Date('2027-01-01T00:05:00.000Z'))),
    ).toBe('2026-12-31');
  });

  it('posts and pins English recap with rounded solved %, most wrongly accused innocent suspect, and top detective', async () => {
    // Runs at 00:05 UTC on Dec 2 -> recaps Dec 1
    const clock = createFixedClock(new Date('2026-12-02T00:05:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const caseStore = createTestCaseStore();
    const statsStore = createStatsStore(redis);
    const leaderboardStore = createLeaderboardStore(redis, { clock });
    const fakeReddit = createFakeRecapReddit();

    const yesterday = '2026-12-01';
    await redis.set(dailyPostKey(yesterday), 't3_yesterday_post');

    const yCase = await caseStore.getCaseFor({
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      date: yesterday,
    });
    const culpritId = yCase.culprits[0]!;
    const innocents = yCase.suspects.filter(
      (s) => !yCase.culprits.includes(s.id),
    );
    const mostWrongSuspect = innocents[0]!;
    const lessWrongSuspect = innocents[1]!;

    // 3 players finished: 2 solved (1 CASE_CLOSED, 1 PERFECT), 1 COLD_CASE -> 2/3 = 66.67% -> 67%
    await statsStore.incPlayed(yesterday, 't2_u1');
    await statsStore.incPlayed(yesterday, 't2_u2');
    await statsStore.incPlayed(yesterday, 't2_u3');
    await statsStore.recordFinished(yesterday, 'PERFECT');
    await statsStore.recordFinished(yesterday, 'CASE_CLOSED');
    await statsStore.recordFinished(yesterday, 'COLD_CASE');

    // Culprit accused 5 times (should NOT count as wrongly accused)
    // mostWrongSuspect accused 4 times, lessWrongSuspect accused 1 time
    await statsStore.recordAccuse(yesterday, [
      culpritId,
      culpritId,
      culpritId,
      culpritId,
      culpritId,
      mostWrongSuspect.id,
      mostWrongSuspect.id,
      mostWrongSuspect.id,
      mostWrongSuspect.id,
      lessWrongSuspect.id,
    ]);

    // Leaderboard entries: highest scorer is detective_nova (1420 pts, 42s)
    await leaderboardStore.submit(yesterday, 't2_u2', 'detective_beta', 1100, {
      suspicious: false,
      elapsedSec: 55,
    });
    await leaderboardStore.submit(yesterday, 't2_u1', 'detective_nova', 1420, {
      suspicious: false,
      elapsedSec: 42,
    });

    const result = await createDailyRecap({
      redis,
      caseStore,
      statsStore,
      leaderboardStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock,
    });

    expect(result.posted).toBe(true);
    expect(result.date).toBe(yesterday);
    expect(result.postId).toBe('t3_yesterday_post');
    expect(result.commentId).toBe('t1_recap_1');
    expect(result.pinned).toBe(true);

    expect(fakeReddit.calls).toHaveLength(1);
    const call = fakeReddit.calls[0]!;
    expect(call.options.id).toBe('t3_yesterday_post');
    expect(call.options.runAs).toBe('APP');
    expect(call.distinguishCalls).toEqual([true]);

    const body = 'text' in call.options ? call.options.text : '';
    expect(body).toContain(`Case #${yCase.caseNo} Recap:`);
    expect(body).toContain('Solved: 67% of 3 detectives');
    expect(body).toContain(
      `Most wrongly accused: ${mostWrongSuspect.name} (4x)`,
    );
    expect(body).toContain('Top detective: detective_nova (1420 pts, 42s)');
    expect(await redis.get(dailyRecapKey(yesterday))).toBe('t1_recap_1');
  });

  it('formats top detective without time when elapsedSec is null', async () => {
    const caseStore = createTestCaseStore();
    const yCase = await caseStore.getCaseFor({
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      date: '2026-12-01',
    });

    const text = buildDailyRecapText({
      dailyCase: yCase,
      stats: {
        played: 1,
        finished: 1,
        solvedRate: 100,
        perfectCount: 1,
        accuseDistribution: [],
      },
      topDetective: {
        rank: 1,
        username: 'sleuth_prime',
        score: 1350,
        elapsedSec: null,
        playerRank: 'detective',
        streak: 5,
        isCurrentUser: false,
      },
    });

    expect(text).toContain('Solved: 100% of 1 detectives');
    expect(text).toContain('Most wrongly accused: none');
    expect(text).toContain('Top detective: sleuth_prime (1350 pts)');
    expect(text).not.toMatch(/pts, \d+s\)/);
  });

  it('ignores culprits when finding the most wrongly accused suspect', async () => {
    const caseStore = createTestCaseStore();
    const yCase = await caseStore.getCaseFor({
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      date: '2026-12-01',
    });
    const culpritId = yCase.culprits[0]!;

    const found = findMostWronglyAccused(yCase, {
      accuseDistribution: [{ suspectId: culpritId, count: 10, percentage: 100 }],
    });
    expect(found).toBeNull();
  });

  it('is idempotent per UTC date via SET NX (sequential and concurrent)', async () => {
    const clock = createFixedClock(new Date('2026-12-03T00:05:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const caseStore = createTestCaseStore();
    const statsStore = createStatsStore(redis);
    const leaderboardStore = createLeaderboardStore(redis, { clock });
    const fakeReddit = createFakeRecapReddit();

    const yesterday = '2026-12-02';
    await redis.set(dailyPostKey(yesterday), 't3_dec2_post');
    await statsStore.incPlayed(yesterday, 't2_u1');
    await statsStore.recordFinished(yesterday, 'CASE_CLOSED');

    const [a, b] = await Promise.all([
      createDailyRecap({
        redis,
        caseStore,
        statsStore,
        leaderboardStore,
        reddit: fakeReddit.client,
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
        clock,
      }),
      createDailyRecap({
        redis,
        caseStore,
        statsStore,
        leaderboardStore,
        reddit: fakeReddit.client,
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
        clock,
      }),
    ]);

    expect(fakeReddit.calls).toHaveLength(1);
    expect([a.posted, b.posted].sort()).toEqual([false, true]);

    const third = await createDailyRecap({
      redis,
      caseStore,
      statsStore,
      leaderboardStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock,
    });
    expect(third).toEqual({
      posted: false,
      skippedReason: 'already_posted',
      date: yesterday,
      postId: 't3_dec2_post',
      commentId: 't1_recap_1',
    });
    expect(fakeReddit.calls).toHaveLength(1);
  });

  it('skips cleanly when yesterday has no daily post or zero players', async () => {
    const clock = createFixedClock(new Date('2026-12-04T00:05:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const caseStore = createTestCaseStore();
    const fakeReddit = createFakeRecapReddit();

    const noPost = await createDailyRecap({
      redis,
      caseStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock,
    });
    expect(noPost).toEqual({
      posted: false,
      skippedReason: 'no_post',
      date: '2026-12-03',
      postId: undefined,
      commentId: undefined,
    });
    expect(fakeReddit.calls).toHaveLength(0);

    await redis.set(dailyPostKey('2026-12-03'), 't3_empty_day');
    const noPlayers = await createDailyRecap({
      redis,
      caseStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock,
    });
    expect(noPlayers).toEqual({
      posted: false,
      skippedReason: 'no_players',
      date: '2026-12-03',
      postId: 't3_empty_day',
      commentId: undefined,
    });
    expect(fakeReddit.calls).toHaveLength(0);
  });

  it('releases lock if submitComment fails so a retry succeeds', async () => {
    const clock = createFixedClock(new Date('2026-12-05T00:05:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const caseStore = createTestCaseStore();
    const statsStore = createStatsStore(redis);
    const fakeReddit = createFakeRecapReddit();

    await redis.set(dailyPostKey('2026-12-04'), 't3_dec4_post');
    await statsStore.incPlayed('2026-12-04', 't2_u1');
    await statsStore.recordFinished('2026-12-04', 'CASE_CLOSED');

    fakeReddit.failNextSubmit(new Error('Reddit 503'));
    await expect(
      createDailyRecap({
        redis,
        caseStore,
        statsStore,
        reddit: fakeReddit.client,
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
        clock,
      }),
    ).rejects.toThrow('Reddit 503');

    const retry = await createDailyRecap({
      redis,
      caseStore,
      statsStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock,
    });
    expect(retry.posted).toBe(true);
    expect(retry.commentId).toBe('t1_recap_1');
    expect(fakeReddit.calls[0]?.distinguishCalls).toEqual([true]);
  });

  it('serves POST /internal/scheduler/daily-recap and matches devvit.json cron 5 0 * * *', async () => {
    const clock = createFixedClock(new Date('2026-12-06T00:05:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const statsStore = createStatsStore(redis);
    const fakeReddit = createFakeRecapReddit();

    await redis.set(dailyPostKey('2026-12-05'), 't3_dec5_post');
    await statsStore.incPlayed('2026-12-05', 't2_u1');
    await statsStore.recordFinished('2026-12-05', 'PERFECT');

    const app = createSchedulerApp({
      redis,
      recapReddit: fakeReddit.client,
      clock,
      getSecret: async () => TEST_SECRET,
      getSubredditContext: () => ({
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
      }),
    });

    const res = await app.request(DAILY_RECAP_SCHEDULER_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'daily-recap', data: {} }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 'ok',
      posted: true,
      date: '2026-12-05',
      postId: 't3_dec5_post',
      commentId: 't1_recap_1',
    });

    const raw = readFileSync(resolve(process.cwd(), 'devvit.json'), 'utf8');
    const config = JSON.parse(raw) as {
      scheduler?: { tasks?: Record<string, { endpoint?: string; cron?: string }> };
    };
    expect(config.scheduler?.tasks?.['daily-recap']).toEqual({
      endpoint: DAILY_RECAP_SCHEDULER_PATH,
      cron: '5 0 * * *',
    });
  });
});
