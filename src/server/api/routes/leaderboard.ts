import type { Hono } from 'hono';
import type { LeaderboardResponse } from '../../../shared/types/api';
import { isoWeek } from '../../core/progression';
import { utcDate } from '../../storage/clock';
import { apiError } from '../errors';
import { resolveAuthContext, type RouteServices } from '../services';
import { validateLeaderboardScope } from '../validation';

export const LEADERBOARD_TOP_LIMIT = 20;

export function registerLeaderboardRoute(
  app: Hono,
  services: RouteServices,
): void {
  app.get('/api/leaderboard', async (c) => {
    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) {
      return auth.response;
    }

    const scopeCheck = validateLeaderboardScope(c.req.query('scope'));
    if (!scopeCheck.ok) {
      return apiError(c, 'BAD_REQUEST', scopeCheck.message, 400);
    }

    const { ctx } = auth;
    const scope = scopeCheck.data;
    const date = utcDate(services.clock.now());
    const periodKey = scope === 'day' ? date : isoWeek(date);

    const [top, me] = await Promise.all([
      services.leaderboardStore.top(scope, LEADERBOARD_TOP_LIMIT, {
        date,
        currentUserId: ctx.userId,
      }),
      services.leaderboardStore.me(scope, ctx.userId, { date }),
    ]);

    const body: LeaderboardResponse = {
      v: 1,
      scope,
      periodKey,
      top,
      me,
    };

    return c.json(body, 200);
  });
}
