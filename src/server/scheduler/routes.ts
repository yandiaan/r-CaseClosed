import { Hono } from 'hono';
import {
  context,
  reddit,
  type TaskResponse,
} from '@devvit/web/server';
import type { TriggerResponse, UiResponse } from '@devvit/web/shared';
import { createCaseStore, type CaseStore } from '../storage/caseStore';
import { systemClock, todayUtc, type Clock } from '../storage/clock';
import {
  createLeaderboardStore,
  type LeaderboardStore,
} from '../storage/leaderboardStore';
import type { RedisLike } from '../storage/redis';
import { createStatsStore, type StatsStore } from '../storage/statsStore';
import {
  createDailyPost,
  type DailyPostRedditClient,
} from './dailyPost';
import {
  createDailyRecap,
  type DailyRecapRedditClient,
  type DailyRecapSkippedReason,
} from './dailyRecap';

export const DAILY_POST_SCHEDULER_PATH = '/internal/scheduler/daily-post';
export const DAILY_RECAP_SCHEDULER_PATH = '/internal/scheduler/daily-recap';
export const ON_APP_INSTALL_TRIGGER_PATH = '/internal/on-app-install';
export const CREATE_DAILY_POST_MENU_PATH = '/internal/menu/create-daily-post';

export interface SubredditContext {
  subredditId: string;
  subredditName: string;
}

export interface DevvitSubredditContextLike {
  readonly subredditId?: string | undefined;
  readonly subredditName?: string | undefined;
}

/**
 * Extract subreddit identity from Devvit request context for internal
 * scheduler and trigger endpoints (where `userId` may be absent).
 */
export function getSchedulerSubredditContext(
  ctx: DevvitSubredditContextLike = context,
): SubredditContext {
  const subredditId = ctx.subredditId?.trim();
  const subredditName = ctx.subredditName?.trim();
  if (!subredditId || !subredditName) {
    throw new Error(
      'Invalid Devvit scheduler context: missing subredditId or subredditName',
    );
  }
  return { subredditId, subredditName };
}

export type SchedulerRedditClient = DailyPostRedditClient &
  Partial<DailyRecapRedditClient>;

export interface SchedulerAppDeps {
  redis: RedisLike;
  caseStore?: CaseStore;
  statsStore?: StatsStore;
  leaderboardStore?: LeaderboardStore;
  reddit?: SchedulerRedditClient;
  recapReddit?: DailyRecapRedditClient;
  getSubredditContext?: () => SubredditContext | Promise<SubredditContext>;
  clock?: Clock;
  getSecret?: () => Promise<string | undefined>;
}

function extractInstallErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim().length > 0) {
      return code.trim();
    }
  }
  return 'DAILY_POST_FAILED';
}

function buildRedditPostUrl(subredditName: string, postId: string): string {
  const bareId = postId.replace(/^t3_/, '');
  return `https://www.reddit.com/r/${encodeURIComponent(subredditName)}/comments/${encodeURIComponent(bareId)}/`;
}

/**
 * Hono sub-app serving Devvit internal scheduler and app-lifecycle trigger
 * endpoints under `/internal/*`.
 */
export function createSchedulerApp(deps: SchedulerAppDeps): Hono {
  const clock = deps.clock ?? systemClock;
  const caseStore =
    deps.caseStore ??
    createCaseStore(deps.getSecret ? { getSecret: deps.getSecret } : {});
  const statsStore = deps.statsStore ?? createStatsStore(deps.redis);
  const leaderboardStore =
    deps.leaderboardStore ?? createLeaderboardStore(deps.redis, { clock });
  const redditClient: DailyPostRedditClient = deps.reddit ?? reddit;
  const recapRedditClient: DailyRecapRedditClient =
    deps.recapReddit ??
    (deps.reddit?.submitComment
      ? (deps.reddit as DailyRecapRedditClient)
      : reddit);
  const getSubredditContext =
    deps.getSubredditContext ?? (() => getSchedulerSubredditContext());

  const app = new Hono();

  app.onError((err, c) => {
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Internal scheduler error.';
    return c.json({ status: 'error', message }, 500);
  });

  app.post(DAILY_POST_SCHEDULER_PATH, async (c) => {
    const sub = await getSubredditContext();
    const result = await createDailyPost({
      redis: deps.redis,
      caseStore,
      reddit: redditClient,
      subredditId: sub.subredditId,
      subredditName: sub.subredditName,
      clock,
    });

    const response: TaskResponse & {
      status: 'ok';
      created: boolean;
      date: string;
      postId: string | null;
    } = {
      status: 'ok',
      created: result.created,
      date: result.date,
      postId: result.postId ?? null,
    };
    return c.json(response, 200);
  });

  app.post(DAILY_RECAP_SCHEDULER_PATH, async (c) => {
    const sub = await getSubredditContext();
    const result = await createDailyRecap({
      redis: deps.redis,
      caseStore,
      statsStore,
      leaderboardStore,
      reddit: recapRedditClient,
      subredditId: sub.subredditId,
      subredditName: sub.subredditName,
      clock,
    });

    const response: TaskResponse & {
      status: 'ok';
      posted: boolean;
      skippedReason?: DailyRecapSkippedReason;
      date: string;
      postId: string | null;
      commentId: string | null;
    } = {
      status: 'ok',
      posted: result.posted,
      ...(result.skippedReason ? { skippedReason: result.skippedReason } : {}),
      date: result.date,
      postId: result.postId ?? null,
      commentId: result.commentId ?? null,
    };
    return c.json(response, 200);
  });

  app.post(ON_APP_INSTALL_TRIGGER_PATH, async (c) => {
    const date = todayUtc(clock);
    try {
      const sub = await getSubredditContext();
      const result = await createDailyPost({
        redis: deps.redis,
        caseStore,
        reddit: redditClient,
        subredditId: sub.subredditId,
        subredditName: sub.subredditName,
        clock,
      });

      const response: TriggerResponse & {
        status: 'ok';
        created: boolean;
        date: string;
        postId: string | null;
      } = {
        status: 'ok',
        created: result.created,
        date: result.date,
        postId: result.postId ?? null,
      };
      return c.json(response, 200);
    } catch (err) {
      const code = extractInstallErrorCode(err);
      const message =
        err instanceof Error && err.message ? err.message : String(err);
      console.error(
        `[on-app-install] Failed to create initial daily post for ${date} (${code}): ${message}. The post will be created by the next daily-post cron, or after setting SERVER_SECRET.`,
      );

      const response: TriggerResponse & {
        status: 'ok';
        created: false;
        date: string;
        postId: null;
        skippedReason: string;
      } = {
        status: 'ok',
        created: false,
        date,
        postId: null,
        skippedReason: code,
      };
      return c.json(response, 200);
    }
  });

  app.post(CREATE_DAILY_POST_MENU_PATH, async (c) => {
    const date = todayUtc(clock);
    try {
      const sub = await getSubredditContext();
      const result = await createDailyPost({
        redis: deps.redis,
        caseStore,
        reddit: redditClient,
        subredditId: sub.subredditId,
        subredditName: sub.subredditName,
        clock,
      });

      if (result.created) {
        const label =
          result.caseNo !== undefined
            ? `Case #${result.caseNo} posted`
            : "Today's case posted";
        const navigateTo =
          result.postUrl ??
          (result.postId
            ? buildRedditPostUrl(sub.subredditName, result.postId)
            : undefined);
        const response: UiResponse = {
          showToast: { text: label, appearance: 'success' },
          ...(navigateTo ? { navigateTo } : {}),
        };
        return c.json(response, 200);
      }

      if (result.postId) {
        const response: UiResponse = {
          showToast: {
            text: "Today's case is already posted",
            appearance: 'neutral',
          },
          navigateTo: buildRedditPostUrl(sub.subredditName, result.postId),
        };
        return c.json(response, 200);
      }

      const response: UiResponse = {
        showToast: {
          text: "Today's case is already being created",
          appearance: 'neutral',
        },
      };
      return c.json(response, 200);
    } catch (err) {
      const code = extractInstallErrorCode(err);
      const message =
        err instanceof Error && err.message ? err.message : String(err);
      console.error(
        `[menu/create-daily-post] Failed to create daily post for ${date} (${code}): ${message}`,
      );

      const toastText =
        code === 'MISSING_SERVER_SECRET'
          ? "Failed to create today's case: SERVER_SECRET is not configured."
          : `Failed to create today's case: ${message}`;
      const response: UiResponse = {
        showToast: { text: toastText, appearance: 'neutral' },
      };
      return c.json(response, 200);
    }
  });

  return app;
}
