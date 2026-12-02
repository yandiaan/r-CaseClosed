import type { Hono } from 'hono';
import { accuse } from '../../core/engine';
import { utcDate } from '../../storage/clock';
import { onCaseFinished } from '../../storage/finishCase';
import { apiError } from '../errors';
import { tryApplyDetectiveFlair } from '../flair';
import { resolveAuthContext, type RouteServices } from '../services';
import { parseJsonBody, validateAccuseBody } from '../validation';

export function registerAccuseRoute(app: Hono, services: RouteServices): void {
  app.post('/api/accuse', async (c) => {
    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) {
      return auth.response;
    }

    const rawBody = await parseJsonBody(c);
    if (!rawBody.ok) {
      return apiError(c, 'BAD_REQUEST', rawBody.message, 400);
    }

    const validated = validateAccuseBody(rawBody.data);
    if (!validated.ok) {
      return apiError(c, 'BAD_REQUEST', validated.message, 400);
    }

    const { ctx } = auth;
    const nowMs = services.clock.now();
    const date = utcDate(nowMs);
    const expectedDate = c.req.header('x-case-date');
    if (expectedDate && expectedDate !== date)
      return apiError(c, 'CASE_EXPIRED', 'The case has changed. Open today’s case.');

    return services.sessionStore.update(date, ctx.userId, async (session) => {
      if (!session) {
        return {
          save: false,
          result: apiError(
            c,
            'INVALID_ACTION_ORDER',
            'Session not initialized. Call GET /api/init first.',
          ),
        };
      }

      const todayCase = await services.caseStore.getCaseFor({
        subredditId: ctx.subredditId,
        subredditName: ctx.subredditName,
        date,
      });

      // Score is computed strictly server-side from session.log + Case truth (US-7).
      const outcome = accuse(
        todayCase,
        session,
        {
          culpritIds: validated.data.culpritIds,
          method: validated.data.method,
          keyEvidenceId: validated.data.keyEvidenceId,
        },
        nowMs,
      );
      if (!outcome.ok) {
        return {
          save: false,
          result: apiError(c, outcome.code, outcome.message),
        };
      }

      const accuseStatMarker = `accuse:stat:${date}:${ctx.userId}:${outcome.session.log.length}`;

      if (outcome.session.done && outcome.session.result !== null) {
        const username = ctx.username ?? ctx.userId;
        const finished = await onCaseFinished(
          {
            date,
            userId: ctx.userId,
            username,
            session: outcome.session,
            case: todayCase,
          },
          {
            redis: services.redis,
            clock: services.clock,
            profileStore: services.profileStore,
            leaderboardStore: services.leaderboardStore,
            // Accusations are recorded per-attempt below to avoid double counting.
            statsStore: {
              ...services.statsStore,
              recordAccuse: async () => {},
            },
          },
        );

        if (!finished.applied) {
          return {
            save: false,
            result: apiError(
              c,
              'CASE_ALREADY_FINISHED',
              'Case session is already finished.',
            ),
          };
        }

        if ((await services.redis.set(accuseStatMarker, '1', { nx: true })) === 'OK') {
          await services.statsStore.recordAccuse(date, validated.data.culpritIds);
        }

        const suspectIds = todayCase.suspects.map((sus) => sus.id);
        const communityStats = await services.statsStore.get(date, suspectIds);

        const enrichedResult = {
          ...outcome.session.result,
          rankInSub: finished.rankInSub,
          communityStats,
          streak: finished.profile.streak,
          rank: finished.profile.rank,
        };
        outcome.session.result = enrichedResult;
        if (outcome.response.result !== null) {
          outcome.response.result = structuredClone(enrichedResult);
        }

        if (finished.profile.flairOptIn) {
          await tryApplyDetectiveFlair({
            reddit: services.reddit,
            subredditName: ctx.subredditName,
            username: ctx.username,
            userId: ctx.userId,
            rank: finished.profile.rank,
            streak: finished.profile.streak,
          });
        }
      } else {
        if ((await services.redis.set(accuseStatMarker, '1', { nx: true })) === 'OK') {
          await services.statsStore.recordAccuse(date, validated.data.culpritIds);
        }
      }

      return {
        save: true,
        next: outcome.session,
        result: c.json(outcome.response, 200),
      };
    });
  });
}
