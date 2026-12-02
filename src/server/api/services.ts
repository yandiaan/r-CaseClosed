import type { Context } from 'hono';
import type { SessionRecord } from '../core/engine';
import {
  UnauthenticatedError,
  type RequestContext,
} from '../devvit/context';
import type { CaseStore } from '../storage/caseStore';
import type { Clock } from '../storage/clock';
import type { LeaderboardStore } from '../storage/leaderboardStore';
import type { ProfileStore } from '../storage/profileStore';
import type { RedisLike } from '../storage/redis';
import type { SessionStore } from '../storage/sessionStore';
import type { StatsStore } from '../storage/statsStore';
import { apiError } from './errors';
import type { RedditLike } from './reddit';

export interface RouteServices {
  getContext: () => RequestContext | Promise<RequestContext>;
  getPostId: () => string | undefined | Promise<string | undefined>;
  clock: Clock;
  redis: RedisLike;
  reddit: RedditLike;
  caseStore: CaseStore;
  sessionStore: SessionStore<SessionRecord>;
  profileStore: ProfileStore;
  leaderboardStore: LeaderboardStore;
  statsStore: StatsStore;
}

const AUTH_CONTEXT_VAR = 'caseclosedAuthContext';

export type AuthResolution =
  | { ok: true; ctx: RequestContext }
  | { ok: false; response: Response };

export async function resolveAuthContext(
  c: Context,
  services: RouteServices,
): Promise<AuthResolution> {
  const cached = c.get(AUTH_CONTEXT_VAR) as RequestContext | undefined;
  if (cached !== undefined) {
    return { ok: true, ctx: cached };
  }
  try {
    const ctx = await services.getContext();
    c.set(AUTH_CONTEXT_VAR, ctx);
    return { ok: true, ctx };
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return {
        ok: false,
        response: apiError(c, 'UNAUTHORIZED', err.message, 401),
      };
    }
    throw err;
  }
}
