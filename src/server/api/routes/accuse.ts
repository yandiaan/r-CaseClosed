import type { Hono } from 'hono';
import { accuse } from '../../core/engine';
import { utcDate } from '../../storage/clock';
import { apiError } from '../errors';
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

    const session = await services.sessionStore.get(date, ctx.userId);
    if (!session) {
      return apiError(
        c,
        'INVALID_ACTION_ORDER',
        'Session not initialized. Call GET /api/init first.',
      );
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
      return apiError(c, outcome.code, outcome.message);
    }

    // TODO(A-19/A-21): update leaderboard, user streak/rank, and community stats when outcome.session.done is true.
    await services.sessionStore.save(date, ctx.userId, outcome.session);
    return c.json(outcome.response, 200);
  });
}
