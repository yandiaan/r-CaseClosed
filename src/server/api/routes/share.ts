import type { Hono } from 'hono';
import enCase from '../../../shared/i18n/en/case.json';
import idCase from '../../../shared/i18n/id/case.json';
import type {
  CaseOutcome,
  CaseResult,
  LanguageCode,
  ShareResponse,
} from '../../../shared/types/api';
import type { SessionRecord } from '../../core/engine';
import type { Case } from '../../core/types';
import { utcDate } from '../../storage/clock';
import { dailyPostKey, postKey } from '../../storage/keys';
import { apiError } from '../errors';
import { resolveAuthContext, type RouteServices } from '../services';
import { parseJsonBody, validateShareBody } from '../validation';

const CASE_TABLES: Record<LanguageCode, Record<string, string>> = {
  en: enCase,
  id: idCase,
};

function interpolate(
  template: string,
  params: Record<string, string | number>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (full, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : full,
  );
}

function outcomeEmoji(outcome: CaseOutcome): string {
  if (outcome === 'PERFECT') return '⭐';
  if (outcome === 'CASE_CLOSED') return '🟩';
  return '⬛';
}

/**
 * Format a spoiler-free emoji share comment in the player's chosen language
 * without exposing culprit, suspect, room, or key-evidence names.
 */
export function formatShareComment(params: {
  lang: LanguageCode;
  todayCase: Case;
  session: SessionRecord;
  result: CaseResult;
  username: string;
}): string {
  const { lang, todayCase, session, result, username } = params;
  const table = CASE_TABLES[lang] ?? CASE_TABLES.en;
  const key = `case.share.${result.outcome}`;
  const template = table[key] ?? CASE_TABLES.en[key] ?? '';

  const foundClues = todayCase.sceneObjects.filter(
    (obj) =>
      obj.kind === 'evidence' && session.inspectedObjectIds.includes(obj.id),
  ).length;
  const wrongTries = '🟥'.repeat(result.scoreBreakdown.wrongAccusations);
  const grid = `🔍×${foundClues} | ⚡×${result.scoreBreakdown.correctRefutes} | ${wrongTries}${outcomeEmoji(result.outcome)}`;

  return interpolate(template, {
    caseNo: todayCase.caseNo,
    user: username,
    score: result.score,
    sec: result.elapsedSec,
    streak: result.streak,
    grid,
  });
}

function toPostThingId(rawPostId: string): `t3_${string}` {
  return rawPostId.startsWith('t3_')
    ? (rawPostId as `t3_${string}`)
    : (`t3_${rawPostId}` as `t3_${string}`);
}

export function registerShareRoute(app: Hono, services: RouteServices): void {
  app.post('/api/share', async (c) => {
    const auth = await resolveAuthContext(c, services);
    if (!auth.ok) {
      return auth.response;
    }

    const rawBody = await parseJsonBody(c);
    if (!rawBody.ok) {
      return apiError(c, 'BAD_REQUEST', rawBody.message, 400);
    }

    const validated = validateShareBody(rawBody.data);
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

    const session = await services.sessionStore.get(date, ctx.userId);
    if (!session) {
      return apiError(
        c,
        'INVALID_ACTION_ORDER',
        'Session not initialized. Call GET /api/init first.',
      );
    }

    if (!session.done || session.result === null) {
      return apiError(
        c,
        'CASE_NOT_FINISHED',
        'Case must be finished before sharing.',
      );
    }

    if (session.shared) {
      return apiError(
        c,
        'ALREADY_SHARED',
        'Case result has already been shared.',
      );
    }

    const shareMarker = `share:${date}:${ctx.userId}`;
    if ((await services.redis.set(shareMarker, '1', { nx: true })) !== 'OK') {
      return apiError(
        c,
        'ALREADY_SHARED',
        'Case result has already been shared.',
      );
    }

    let posted = false;
    try {
      const rawPostId =
        (ctx as { postId?: string }).postId ?? (await services.getPostId());
      const trimmedPostId =
        typeof rawPostId === 'string' ? rawPostId.trim() : '';
      if (!trimmedPostId) {
        await services.redis.del(shareMarker);
        return apiError(
          c,
          'INTERNAL_ERROR',
          'Missing postId in Devvit request context.',
          500,
        );
      }

      let targetPost = toPostThingId(trimmedPostId);
      const openedDate = await services.redis.get(postKey(targetPost));
      if (openedDate && openedDate !== date) {
        const dailyPost = await services.redis.get(dailyPostKey(date));
        if (!dailyPost || dailyPost === 'pending') {
          await services.redis.del(shareMarker);
          return apiError(c, 'NOT_FOUND', 'Today’s Reddit case thread is not ready.');
        }
        targetPost = toPostThingId(dailyPost);
      }

      const [todayCase, profile] = await Promise.all([
        services.caseStore.getCaseFor({
          subredditId: ctx.subredditId,
          subredditName: ctx.subredditName,
          date,
        }),
        services.profileStore.get(ctx.userId),
      ]);

      const commentText = formatShareComment({
        lang: profile.lang,
        todayCase,
        session,
        result: {
          ...session.result,
          streak: profile.streak,
          rank: profile.rank,
        },
        username: ctx.username ?? ctx.userId,
      });

      const comment = await services.reddit.submitComment({
        id: targetPost,
        text: commentText,
        runAs: 'APP',
      });
      posted = true;

      await services.statsStore.incShares(date);
      await services.sessionStore.update(date, ctx.userId, (latest) => ({
        save: true,
        next: {
          ...(latest ?? session),
          shared: true,
        },
        result: undefined,
      }));

      const body: ShareResponse = {
        v: 1,
        commentId: comment.id,
        commentUrl: comment.url,
      };
      return c.json(body, 200);
    } catch (err) {
      if (!posted) await services.redis.del(shareMarker);
      throw err;
    }
  });
}
