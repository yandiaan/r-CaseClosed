import { Hono } from 'hono';
import {
  context,
  reddit,
  type TaskResponse,
} from '@devvit/web/server';
import type { TriggerResponse } from '@devvit/web/shared';
import { createCaseStore, type CaseStore } from '../storage/caseStore';
import { systemClock, type Clock } from '../storage/clock';
import type { RedisLike } from '../storage/redis';
import {
  createDailyPost,
  type DailyPostRedditClient,
} from './dailyPost';

export const DAILY_POST_SCHEDULER_PATH = '/internal/scheduler/daily-post';
export const ON_APP_INSTALL_TRIGGER_PATH = '/internal/on-app-install';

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

export interface SchedulerAppDeps {
  redis: RedisLike;
  caseStore?: CaseStore;
  reddit?: DailyPostRedditClient;
  getSubredditContext?: () => SubredditContext | Promise<SubredditContext>;
  clock?: Clock;
  getSecret?: () => Promise<string | undefined>;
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
  const redditClient: DailyPostRedditClient = deps.reddit ?? reddit;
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

  app.post(ON_APP_INSTALL_TRIGGER_PATH, async (c) => {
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
  });

  return app;
}
