import type { Hono } from 'hono';
import type { SettingsResponse } from '../../../shared/types/api';
import { apiError } from '../errors';
import { tryApplyDetectiveFlair, tryRemoveDetectiveFlair } from '../flair';
import { resolveAuthContext, type RouteServices } from '../services';
import { parseJsonBody, validateSettingsBody } from '../validation';

export function registerSettingsRoute(app: Hono, services: RouteServices): void {
  app.post('/api/settings', async (c) => {
    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) {
      return auth.response;
    }

    const rawBody = await parseJsonBody(c);
    if (!rawBody.ok) {
      return apiError(c, 'BAD_REQUEST', rawBody.message, 400);
    }

    const validated = validateSettingsBody(rawBody.data);
    if (!validated.ok) {
      return apiError(c, 'BAD_REQUEST', validated.message, 400);
    }

    const { ctx } = auth;
    const updated = await services.profileStore.setSettings(
      ctx.userId,
      validated.data,
    );

    if (validated.data.flairOptIn === true) {
      await tryApplyDetectiveFlair({
        reddit: services.reddit,
        subredditName: ctx.subredditName,
        username: ctx.username,
        userId: ctx.userId,
        rank: updated.rank,
        streak: updated.streak,
      });
    } else if (validated.data.flairOptIn === false) {
      await tryRemoveDetectiveFlair({
        reddit: services.reddit,
        subredditName: ctx.subredditName,
        username: ctx.username,
        userId: ctx.userId,
      });
    }

    const body: SettingsResponse = {
      v: 1,
      ok: true,
      lang: updated.lang,
      flairOptIn: updated.flairOptIn,
    };

    return c.json(body, 200);
  });
}
