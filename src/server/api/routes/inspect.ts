import type { Hono } from 'hono';
import { inspect } from '../../core/engine';
import { utcDate } from '../../storage/clock';
import { apiError } from '../errors';
import { resolveAuthContext, type RouteServices } from '../services';
import { parseJsonBody, validateInspectBody } from '../validation';

export function registerInspectRoute(app: Hono, services: RouteServices): void {
  app.post('/api/inspect', async (c) => {
    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) {
      return auth.response;
    }

    const rawBody = await parseJsonBody(c);
    if (!rawBody.ok) {
      return apiError(c, 'BAD_REQUEST', rawBody.message, 400);
    }

    const validated = validateInspectBody(rawBody.data);
    if (!validated.ok) {
      return apiError(c, 'BAD_REQUEST', validated.message, 400);
    }

    const { ctx } = auth;
    const nowMs = services.clock.now();
    const date = utcDate(nowMs);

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

      const outcome = inspect(todayCase, session, validated.data.objectId, nowMs);
      if (!outcome.ok) {
        return {
          save: false,
          result: apiError(c, outcome.code, outcome.message),
        };
      }

      return {
        save: true,
        next: outcome.session,
        result: c.json(outcome.response, 200),
      };
    });
  });
}
