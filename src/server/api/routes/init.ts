import type { Hono } from 'hono';
import type { InitResponse, UserProfile } from '../../../shared/types/api';
import { createSession, toSessionState } from '../../core/engine';
import { toPublicCase } from '../../core/toPublicCase';
import { utcDate } from '../../storage/clock';
import { resolveAuthContext, type RouteServices } from '../services';

export function registerInitRoute(app: Hono, services: RouteServices): void {
  app.get('/api/init', async (c) => {
    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) {
      return auth.response;
    }

    const { ctx } = auth;
    const nowMs = services.clock.now();
    const date = utcDate(nowMs);

    const todayCase = await services.caseStore.getCaseFor({
      subredditId: ctx.subredditId,
      subredditName: ctx.subredditName,
      date,
    });

    const { session } = await services.sessionStore.createIfAbsent(
      date,
      ctx.userId,
      createSession(todayCase, nowMs),
    );

    const publicCase = toPublicCase(todayCase, {
      inspectedObjectIds: session.inspectedObjectIds,
      askedSuspectIds: session.askedSuspectIds,
      refutedStatementIds: session.refutedStatementIds,
    });

    const sessionState = toSessionState(todayCase, session, nowMs);

    const user: UserProfile = {
      name: ctx.username ?? ctx.userId,
      // TODO(A-20): fetch Snoovatar URL from Reddit API / user profile store.
      snoovatarUrl: null,
      // TODO(A-19): load persisted streak, bestStreak, solvedCount, perfectCount, rank, and hasPlayedBefore.
      streak: 0,
      bestStreak: 0,
      solvedCount: 0,
      perfectCount: 0,
      rank: 'rookie',
      // TODO(A-20): load persisted language and flairOptIn from user settings store.
      lang: 'en',
      flairOptIn: false,
      hasPlayedBefore: false,
    };

    const body: InitResponse = {
      v: 1,
      user,
      case: publicCase,
      session: sessionState,
    };

    return c.json(body, 200);
  });
}
