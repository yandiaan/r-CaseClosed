import type { Hono } from 'hono';
import type { PlayerHubResponse } from '../../../shared/types/api';
import { parseUtcDateMs } from '../../core/progression';
import { utcDate } from '../../storage/clock';
import { resolveAuthContext, type RouteServices } from '../services';

const DAY = 86_400_000;
const LEVELS = 20;

export function registerPlayerRoute(app: Hono, services: RouteServices): void {
  app.get('/api/player', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) return auth.response;

    const { userId, username } = auth.ctx;
    const today = utcDate(services.clock.now());
    const midnight = parseUtcDateMs(today);
    const dates = Array.from({ length: 7 }, (_, index) => utcDate(midnight - (6 - index) * DAY));
    const [profile, sessions] = await Promise.all([
      services.profileStore.get(userId),
      Promise.all(dates.map(date => services.sessionStore.get(date, userId))),
    ]);
    const calendar = dates.map((date, index) => {
      const session = sessions[index];
      return {
        date,
        status: session?.result?.outcome ?? (session ? 'IN_PROGRESS' as const : 'UNPLAYED' as const),
      };
    });
    const result = sessions.at(-1)?.result;
    const body: PlayerHubResponse = {
      v: 1,
      name: username ?? null,
      lang: profile.lang,
      rank: profile.rank,
      streak: profile.streak,
      bestStreak: profile.best,
      solved: profile.solved,
      perfect: profile.perfect,
      level: Math.min(profile.solved + 1, LEVELS),
      levelCount: LEVELS,
      today,
      nextCaseAt: midnight + DAY,
      todayScore: result?.score ?? null,
      calendar,
    };
    return c.json(body);
  });
}
