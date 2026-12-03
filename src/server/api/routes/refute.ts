import type { Hono } from 'hono';
import { refute } from '../../core/engine';
import { utcDate } from '../../storage/clock';
import { apiError } from '../errors';
import { resolveAuthContext, type RouteServices } from '../services';
import { parseJsonBody, validateRefuteBody } from '../validation';

export function registerRefuteRoute(app: Hono, services: RouteServices): void {
  app.post('/api/refute', async (c) => {
    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) {
      return auth.response;
    }

    const rawBody = await parseJsonBody(c);
    if (!rawBody.ok) {
      return apiError(c, 'BAD_REQUEST', rawBody.message, 400);
    }

    const validated = validateRefuteBody(rawBody.data);
    if (!validated.ok) {
      return apiError(c, 'BAD_REQUEST', validated.message, 400);
    }

    const { ctx } = auth;
    const nowMs = services.clock.now();
    const date = utcDate(nowMs);
    const expectedDate = c.req.header('x-case-date');
    if (expectedDate && expectedDate !== date) {
      return apiError(c, 'CASE_EXPIRED', 'The case has changed. Open today’s case.');
    }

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

      const outcome = refute(
        todayCase,
        session,
        validated.data.statementId,
        validated.data.evidenceId,
        nowMs,
      );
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
