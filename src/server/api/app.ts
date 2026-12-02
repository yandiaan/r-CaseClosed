import { context as devvitContext } from '@devvit/web/server';
import { Hono } from 'hono';
import type { SessionRecord } from '../core/engine';
import type { RequestContext } from '../devvit/context';
import { createCaseStore } from '../storage/caseStore';
import { systemClock, type Clock } from '../storage/clock';
import { createLeaderboardStore } from '../storage/leaderboardStore';
import { createProfileStore } from '../storage/profileStore';
import type { RedisLike } from '../storage/redis';
import { createSessionStore } from '../storage/sessionStore';
import { createStatsStore } from '../storage/statsStore';
import { apiError } from './errors';
import { createRateLimitMiddleware } from './rateLimit';
import { createDevvitRedditAdapter, type RedditLike } from './reddit';
import { registerAccuseRoute } from './routes/accuse';
import { registerAskRoute } from './routes/ask';
import { registerInitRoute } from './routes/init';
import { registerInspectRoute } from './routes/inspect';
import { registerLeaderboardRoute } from './routes/leaderboard';
import { registerPlayerRoute } from './routes/player';
import { registerRefuteRoute } from './routes/refute';
import { registerSettingsRoute } from './routes/settings';
import { registerShareRoute } from './routes/share';
import type { RouteServices } from './services';

export interface ApiAppDeps {
  redis: RedisLike;
  getContext: () => RequestContext | Promise<RequestContext>;
  getPostId?: () => string | undefined | Promise<string | undefined>;
  reddit?: RedditLike;
  clock?: Clock;
  getSecret?: () => Promise<string | undefined>;
}

function defaultGetPostId(): string | undefined {
  try {
    return devvitContext.postId;
  } catch {
    return undefined;
  }
}

export function createApiApp(deps: ApiAppDeps): Hono {
  const clock = deps.clock ?? systemClock;
  const caseStore = createCaseStore(
    deps.getSecret ? { getSecret: deps.getSecret } : {},
  );
  const sessionStore = createSessionStore<SessionRecord>(deps.redis, { clock });
  const profileStore = createProfileStore(deps.redis);
  const leaderboardStore = createLeaderboardStore(deps.redis, { clock });
  const statsStore = createStatsStore(deps.redis);
  const reddit = deps.reddit ?? createDevvitRedditAdapter();
  const getPostId = deps.getPostId ?? defaultGetPostId;

  const services: RouteServices = {
    getContext: deps.getContext,
    getPostId,
    clock,
    redis: deps.redis,
    reddit,
    caseStore,
    sessionStore,
    profileStore,
    leaderboardStore,
    statsStore,
  };

  const app = new Hono();

  app.onError((err, c) => {
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Internal server error.';
    return apiError(c, 'INTERNAL_ERROR', message, 500);
  });

  app.get('/api/health', (c) => {
    return c.json({ ok: true, service: 'case-closed' });
  });

  app.use('/api/*', createRateLimitMiddleware(services));

  registerInitRoute(app, services);
  registerPlayerRoute(app, services);
  registerSettingsRoute(app, services);
  registerInspectRoute(app, services);
  registerAskRoute(app, services);
  registerRefuteRoute(app, services);
  registerAccuseRoute(app, services);
  registerShareRoute(app, services);
  registerLeaderboardRoute(app, services);

  return app;
}
