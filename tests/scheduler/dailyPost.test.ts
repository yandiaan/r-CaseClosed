import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDailyPostFallbackText,
  buildDailyPostTitle,
  createDailyPost,
  type DailyPostRedditClient,
  type SubmitDailyPostOptions,
} from '../../src/server/scheduler/dailyPost';
import {
  CREATE_DAILY_POST_MENU_PATH,
  createSchedulerApp,
  DAILY_POST_SCHEDULER_PATH,
  ON_APP_INSTALL_TRIGGER_PATH,
} from '../../src/server/scheduler/routes';
import { createCaseStore } from '../../src/server/storage/caseStore';
import { createFixedClock, type Clock } from '../../src/server/storage/clock';
import { dailyPostKey, keys, postKey } from '../../src/server/storage/keys';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import enCaseStrings from '../../src/shared/i18n/en/case.json';

const TEST_SECRET = 'test-daily-post-secret';
const TEST_SUBREDDIT_ID = 't5_caseclosed';
const TEST_SUBREDDIT_NAME = 'CaseClosedTest';

interface FakeRedditHarness {
  client: DailyPostRedditClient;
  calls: SubmitDailyPostOptions[];
  failNext(error: Error): void;
}

function createFakeReddit(): FakeRedditHarness {
  const calls: SubmitDailyPostOptions[] = [];
  let seq = 0;
  let nextError: Error | null = null;

  return {
    calls,
    failNext(error: Error) {
      nextError = error;
    },
    client: {
      async submitCustomPost(opts: SubmitDailyPostOptions) {
        calls.push(opts);
        if (nextError) {
          const err = nextError;
          nextError = null;
          throw err;
        }
        seq += 1;
        const id = `t3_fake_${seq}`;
        return {
          id,
          url: `https://www.reddit.com/r/${opts.subredditName}/comments/fake_${seq}/`,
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

describe('scheduler/dailyPost', () => {
  it('builds English title from en/case.json without mentioning any other subreddit or user data', async () => {
    const caseStore = createTestCaseStore();
    const dailyCase = await caseStore.getCaseFor({
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      date: '2026-12-01',
    });

    const expectedTheme =
      enCaseStrings[dailyCase.theme.titleKey as keyof typeof enCaseStrings];
    const expectedTwist =
      enCaseStrings[dailyCase.twist.nameKey as keyof typeof enCaseStrings];

    const title = buildDailyPostTitle(dailyCase, 'en');
    expect(title).toBe(
      `Case #${dailyCase.caseNo}: ${expectedTheme} - ${expectedTwist}`,
    );
    expect(title).not.toMatch(/\br\/[A-Za-z0-9_]+/i);
    expect(title).not.toMatch(/\bu\/[A-Za-z0-9_-]+/i);

    const fallback = buildDailyPostFallbackText(dailyCase, 'en');
    const subMentions = fallback.match(/\br\/[A-Za-z0-9_]+/g) ?? [];
    expect(subMentions).toEqual([`r/${TEST_SUBREDDIT_NAME}`]);
    expect(fallback).not.toMatch(/\bu\/[A-Za-z0-9_-]+/i);
  });

  it('creates a daily post once per UTC date and records post:{postId} -> date', async () => {
    const clock = createFixedClock(new Date('2026-12-01T00:00:05.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();
    const caseStore = createTestCaseStore();

    const first = await createDailyPost({
      redis,
      caseStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock,
    });

    expect(first.created).toBe(true);
    expect(first.date).toBe('2026-12-01');
    expect(first.caseNo).toBe(1);
    expect(first.postId).toBe('t3_fake_1');
    expect(first.title).toMatch(/^Case #1: .+ - .+$/);

    expect(fakeReddit.calls).toHaveLength(1);
    expect(fakeReddit.calls[0]).toMatchObject({
      subredditName: TEST_SUBREDDIT_NAME,
      title: first.title,
      entry: 'default',
      postData: { date: '2026-12-01', caseNo: 1 },
    });

    // PRD §4.3: post:{postId} -> date
    expect(await redis.get(postKey('t3_fake_1'))).toBe('2026-12-01');
    expect(await redis.get(keys.post('t3_fake_1'))).toBe('2026-12-01');
    expect(await redis.get(dailyPostKey('2026-12-01'))).toBe('t3_fake_1');
    expect(await redis.get(keys.dailyPost('2026-12-01'))).toBe('t3_fake_1');

    // Sequential retry on same UTC date must not double-post
    const second = await createDailyPost({
      redis,
      caseStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock,
    });

    expect(second).toEqual({
      created: false,
      date: '2026-12-01',
      postId: 't3_fake_1',
    });
    expect(fakeReddit.calls).toHaveLength(1);
  });

  it('prevents double-posting under concurrent invocations via SET NX', async () => {
    const clock = createFixedClock(new Date('2026-12-02T00:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();
    const caseStore = createTestCaseStore();

    const [a, b] = await Promise.all([
      createDailyPost({
        redis,
        caseStore,
        reddit: fakeReddit.client,
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
        clock,
      }),
      createDailyPost({
        redis,
        caseStore,
        reddit: fakeReddit.client,
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
        clock,
      }),
    ]);

    expect(fakeReddit.calls).toHaveLength(1);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(await redis.get(postKey('t3_fake_1'))).toBe('2026-12-02');
  });

  it('uses UTC date and rolls over at 00:00:00.000Z', async () => {
    let nowMs = Date.parse('2026-12-01T23:59:59.999Z');
    const mutableClock: Clock = { now: () => nowMs };
    const redis = createMemoryRedis({ clock: mutableClock });
    const fakeReddit = createFakeReddit();
    const caseStore = createTestCaseStore();

    const day1 = await createDailyPost({
      redis,
      caseStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock: mutableClock,
    });
    expect(day1.created).toBe(true);
    expect(day1.date).toBe('2026-12-01');
    expect(day1.postId).toBe('t3_fake_1');

    // Advance 1ms into 2026-12-02 UTC
    nowMs += 1;

    const day2 = await createDailyPost({
      redis,
      caseStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock: mutableClock,
    });
    expect(day2.created).toBe(true);
    expect(day2.date).toBe('2026-12-02');
    expect(day2.caseNo).toBe(2);
    expect(day2.postId).toBe('t3_fake_2');

    expect(fakeReddit.calls).toHaveLength(2);
    expect(await redis.get(postKey('t3_fake_1'))).toBe('2026-12-01');
    expect(await redis.get(postKey('t3_fake_2'))).toBe('2026-12-02');
  });

  it('releases the lock if submitCustomPost fails so a retry can succeed', async () => {
    const clock = createFixedClock(new Date('2026-12-03T00:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();
    const caseStore = createTestCaseStore();

    fakeReddit.failNext(new Error('Reddit API transient 503'));

    await expect(
      createDailyPost({
        redis,
        caseStore,
        reddit: fakeReddit.client,
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
        clock,
      }),
    ).rejects.toThrow('Reddit API transient 503');

    expect(await redis.get(dailyPostKey('2026-12-03'))).toBeUndefined();

    const retry = await createDailyPost({
      redis,
      caseStore,
      reddit: fakeReddit.client,
      subredditId: TEST_SUBREDDIT_ID,
      subredditName: TEST_SUBREDDIT_NAME,
      clock,
    });
    expect(retry.created).toBe(true);
    expect(retry.postId).toBe('t3_fake_1');
    expect(await redis.get(postKey('t3_fake_1'))).toBe('2026-12-03');
  });
});

describe('scheduler/routes', () => {
  it('handles /internal/on-app-install and /internal/scheduler/daily-post idempotently', async () => {
    const clock = createFixedClock(new Date('2026-12-05T00:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();

    const app = createSchedulerApp({
      redis,
      reddit: fakeReddit.client,
      clock,
      getSecret: async () => TEST_SECRET,
      getSubredditContext: () => ({
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
      }),
    });

    const installRes = await app.request(ON_APP_INSTALL_TRIGGER_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'AppInstall' }),
    });
    expect(installRes.status).toBe(200);
    const installJson = await installRes.json();
    expect(installJson).toEqual({
      status: 'ok',
      created: true,
      date: '2026-12-05',
      postId: 't3_fake_1',
    });

    const cronRes = await app.request(DAILY_POST_SCHEDULER_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'daily-post', data: {} }),
    });
    expect(cronRes.status).toBe(200);
    const cronJson = await cronRes.json();
    expect(cronJson).toEqual({
      status: 'ok',
      created: false,
      date: '2026-12-05',
      postId: 't3_fake_1',
    });

    expect(fakeReddit.calls).toHaveLength(1);
    expect(await redis.get(postKey('t3_fake_1'))).toBe('2026-12-05');
  });

  it('returns 200 with skippedReason MISSING_SERVER_SECRET on /internal/on-app-install when SERVER_SECRET is missing', async () => {
    const clock = createFixedClock(new Date('2026-12-06T00:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const app = createSchedulerApp({
        redis,
        reddit: fakeReddit.client,
        clock,
        getSecret: async () => undefined,
        getSubredditContext: () => ({
          subredditId: TEST_SUBREDDIT_ID,
          subredditName: TEST_SUBREDDIT_NAME,
        }),
      });

      const installRes = await app.request(ON_APP_INSTALL_TRIGGER_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'AppInstall' }),
      });

      expect(installRes.status).toBe(200);
      const installJson = await installRes.json();
      expect(installJson).toEqual({
        status: 'ok',
        created: false,
        date: '2026-12-06',
        postId: null,
        skippedReason: 'MISSING_SERVER_SECRET',
      });
      expect(fakeReddit.calls).toHaveLength(0);
      expect(await redis.get(dailyPostKey('2026-12-06'))).toBeUndefined();
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(String(errorSpy.mock.calls[0]?.[0])).toContain(
        'MISSING_SERVER_SECRET',
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('returns 200 with created false on /internal/on-app-install when reddit.submitCustomPost throws', async () => {
    const clock = createFixedClock(new Date('2026-12-07T00:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();
    fakeReddit.failNext(new Error('Reddit API transient 503'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const app = createSchedulerApp({
        redis,
        reddit: fakeReddit.client,
        clock,
        getSecret: async () => TEST_SECRET,
        getSubredditContext: () => ({
          subredditId: TEST_SUBREDDIT_ID,
          subredditName: TEST_SUBREDDIT_NAME,
        }),
      });

      const installRes = await app.request(ON_APP_INSTALL_TRIGGER_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'AppInstall' }),
      });

      expect(installRes.status).toBe(200);
      const installJson = await installRes.json();
      expect(installJson).toEqual({
        status: 'ok',
        created: false,
        date: '2026-12-07',
        postId: null,
        skippedReason: 'DAILY_POST_FAILED',
      });
      expect(await redis.get(dailyPostKey('2026-12-07'))).toBeUndefined();
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(String(errorSpy.mock.calls[0]?.[0])).toContain('DAILY_POST_FAILED');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('creates today’s case via moderator menu and navigates to it, then toasts and navigates on repeat without double-posting', async () => {
    const clock = createFixedClock(new Date('2026-12-08T12:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();

    const app = createSchedulerApp({
      redis,
      reddit: fakeReddit.client,
      clock,
      getSecret: async () => TEST_SECRET,
      getSubredditContext: () => ({
        subredditId: TEST_SUBREDDIT_ID,
        subredditName: TEST_SUBREDDIT_NAME,
      }),
    });

    const firstRes = await app.request(CREATE_DAILY_POST_MENU_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        location: 'subreddit',
        targetId: TEST_SUBREDDIT_ID,
      }),
    });
    expect(firstRes.status).toBe(200);
    const firstJson = await firstRes.json();
    expect(firstJson).toEqual({
      showToast: { text: 'Case #8 posted', appearance: 'success' },
      navigateTo: `https://www.reddit.com/r/${TEST_SUBREDDIT_NAME}/comments/fake_1/`,
    });
    expect(fakeReddit.calls).toHaveLength(1);
    expect(await redis.get(postKey('t3_fake_1'))).toBe('2026-12-08');

    const secondRes = await app.request(CREATE_DAILY_POST_MENU_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        location: 'subreddit',
        targetId: TEST_SUBREDDIT_ID,
      }),
    });
    expect(secondRes.status).toBe(200);
    const secondJson = await secondRes.json();
    expect(secondJson).toEqual({
      showToast: {
        text: "Today's case is already posted",
        appearance: 'neutral',
      },
      navigateTo: `https://www.reddit.com/r/${TEST_SUBREDDIT_NAME}/comments/fake_1/`,
    });
    expect(fakeReddit.calls).toHaveLength(1);
  });

  it('returns an error toast and never 500 on moderator menu when SERVER_SECRET is missing', async () => {
    const clock = createFixedClock(new Date('2026-12-09T12:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const app = createSchedulerApp({
        redis,
        reddit: fakeReddit.client,
        clock,
        getSecret: async () => undefined,
        getSubredditContext: () => ({
          subredditId: TEST_SUBREDDIT_ID,
          subredditName: TEST_SUBREDDIT_NAME,
        }),
      });

      const res = await app.request(CREATE_DAILY_POST_MENU_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          location: 'subreddit',
          targetId: TEST_SUBREDDIT_ID,
        }),
      });

      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        showToast?: { text?: string; appearance?: string };
        navigateTo?: string;
      };
      expect(json.showToast?.appearance).toBe('neutral');
      expect(json.showToast?.text).toContain('SERVER_SECRET');
      expect(json.navigateTo).toBeUndefined();
      expect(fakeReddit.calls).toHaveLength(0);
      expect(await redis.get(dailyPostKey('2026-12-09'))).toBeUndefined();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('returns an error toast and never 500 on moderator menu when reddit.submitCustomPost or context throws', async () => {
    const clock = createFixedClock(new Date('2026-12-10T12:00:00.000Z'));
    const redis = createMemoryRedis({ clock });
    const fakeReddit = createFakeReddit();
    fakeReddit.failNext(new Error('Reddit API transient 503'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const app = createSchedulerApp({
        redis,
        reddit: fakeReddit.client,
        clock,
        getSecret: async () => TEST_SECRET,
        getSubredditContext: () => ({
          subredditId: TEST_SUBREDDIT_ID,
          subredditName: TEST_SUBREDDIT_NAME,
        }),
      });

      const res = await app.request(CREATE_DAILY_POST_MENU_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          location: 'subreddit',
          targetId: TEST_SUBREDDIT_ID,
        }),
      });

      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        showToast?: { text?: string; appearance?: string };
        navigateTo?: string;
      };
      expect(json.showToast?.appearance).toBe('neutral');
      expect(json.showToast?.text).toContain('Reddit API transient 503');
      expect(json.navigateTo).toBeUndefined();
      expect(await redis.get(dailyPostKey('2026-12-10'))).toBeUndefined();

      const brokenCtxApp = createSchedulerApp({
        redis,
        reddit: fakeReddit.client,
        clock,
        getSecret: async () => TEST_SECRET,
        getSubredditContext: () => {
          throw new Error('Missing subreddit context');
        },
      });
      const ctxRes = await brokenCtxApp.request(CREATE_DAILY_POST_MENU_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          location: 'subreddit',
          targetId: TEST_SUBREDDIT_ID,
        }),
      });
      expect(ctxRes.status).toBe(200);
      const ctxJson = (await ctxRes.json()) as {
        showToast?: { text?: string; appearance?: string };
      };
      expect(ctxJson.showToast?.text).toContain('Missing subreddit context');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('declares daily-post cron, onAppInstall trigger, and moderator menu item in devvit.json', () => {
    const raw = readFileSync(resolve(process.cwd(), 'devvit.json'), 'utf8');
    const config = JSON.parse(raw) as {
      scheduler?: { tasks?: Record<string, { endpoint?: string; cron?: string }> };
      triggers?: { onAppInstall?: string };
      menu?: {
        items?: Array<{
          label?: string;
          location?: string | string[];
          forUserType?: string;
          endpoint?: string;
        }>;
      };
    };

    expect(config.scheduler?.tasks?.['daily-post']).toEqual({
      endpoint: DAILY_POST_SCHEDULER_PATH,
      cron: '0 0 * * *',
    });
    expect(config.triggers?.onAppInstall).toBe(ON_APP_INSTALL_TRIGGER_PATH);
    expect(config.menu?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: "Create today's case",
          location: 'subreddit',
          forUserType: 'moderator',
          endpoint: CREATE_DAILY_POST_MENU_PATH,
        }),
      ]),
    );
  });
});
