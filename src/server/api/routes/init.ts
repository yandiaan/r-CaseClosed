import type { Hono } from 'hono';
import type { InitResponse, UserProfile } from '../../../shared/types/api';
import { createSession, toSessionState } from '../../core/engine';
import { toPublicCase } from '../../core/toPublicCase';
import { buildCaseReveal } from '../../core/reveal';
import { utcDate } from '../../storage/clock';
import { resolveAuthContext, type RouteServices } from '../services';

async function resolveSnoovatarUrl(
  services: RouteServices,
  username: string | undefined,
): Promise<string | null> {
  if (!username || !services.reddit.getSnoovatarUrl) {
    return null;
  }
  try {
    const url = await services.reddit.getSnoovatarUrl(username);
    return typeof url === 'string' && url.length > 0 ? url : null;
  } catch {
    return null;
  }
}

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

    await services.statsStore.incPlayed(date, ctx.userId);

    const [profile, snoovatarUrl] = await Promise.all([
      services.profileStore.get(ctx.userId),
      resolveSnoovatarUrl(services, ctx.username),
    ]);

    const publicCase = toPublicCase(todayCase, {
      inspectedObjectIds: session.inspectedObjectIds,
      askedSuspectIds: session.askedSuspectIds,
      refutedStatementIds: session.refutedStatementIds,
    });

    const sessionState = toSessionState(todayCase, session, nowMs);

    if (sessionState.done && sessionState.result !== null) {
      const suspectIds = todayCase.suspects.map((sus) => sus.id);
      const eligibleForLeaderboard =
        sessionState.result.outcome !== 'COLD_CASE' &&
        !sessionState.result.flaggedFast;

      const [communityStats, meEntry] = await Promise.all([
        services.statsStore.get(date, suspectIds),
        eligibleForLeaderboard
          ? services.leaderboardStore.me('day', ctx.userId, { date })
          : Promise.resolve(null),
      ]);

      sessionState.result = {
        ...sessionState.result,
        reveal: sessionState.result.reveal.clueLinks ? sessionState.result.reveal : buildCaseReveal(todayCase),
        communityStats,
        rankInSub: meEntry?.rank ?? null,
        streak: profile.streak,
        rank: profile.rank,
      };
    }

    const user: UserProfile = {
      name: ctx.username ?? ctx.userId,
      snoovatarUrl,
      streak: profile.streak,
      bestStreak: profile.best,
      solvedCount: profile.solved,
      perfectCount: profile.perfect,
      rank: profile.rank,
      lang: profile.lang,
      flairOptIn: profile.flairOptIn,
      hasPlayedBefore: profile.lastDate !== null,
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
