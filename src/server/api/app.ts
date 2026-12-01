import { Hono } from 'hono';
import type { SessionRecord } from '../core/engine';
import type { RequestContext } from '../devvit/context';
import { createCaseStore } from '../storage/caseStore';
import { systemClock, type Clock } from '../storage/clock';
import type { RedisLike } from '../storage/redis';
import { createSessionStore } from '../storage/sessionStore';
import { apiError } from './errors';
import { registerAccuseRoute } from './routes/accuse';
import { registerAskRoute } from './routes/ask';
import { registerInitRoute } from './routes/init';
import { registerInspectRoute } from './routes/inspect';
import { registerRefuteRoute } from './routes/refute';
import type { RouteServices } from './services';

export interface ApiAppDeps {
  redis: RedisLike;
  getContext: () => RequestContext | Promise<RequestContext>;
  clock?: Clock;
  getSecret?: () => Promise<string | undefined>;
}

export function createApiApp(deps: ApiAppDeps): Hono {
  const clock = deps.clock ?? systemClock;
  const caseStore = createCaseStore(
    deps.getSecret ? { getSecret: deps.getSecret } : {},
  );
  const sessionStore = createSessionStore<SessionRecord>(deps.redis, { clock });

  const services: RouteServices = {
    getContext: deps.getContext,
    clock,
    caseStore,
    sessionStore,
  };

  const app = new Hono();

  app.onError((err, c) => {
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Internal server error.';
    return apiError(c, 'INTERNAL_ERROR', message, 500);
  });

  registerInitRoute(app, services);
  registerInspectRoute(app, services);
  registerAskRoute(app, services);
  registerRefuteRoute(app, services);
  registerAccuseRoute(app, services);

  return app;
}
