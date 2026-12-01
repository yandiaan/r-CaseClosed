import type { CommentSubmissionOptions } from '@devvit/web/server';
import type { T1, T3 } from '@devvit/web/shared';
import enCaseStrings from '../../shared/i18n/en/case.json';
import type { CommunityStats, LeaderboardEntry } from '../../shared/types/api';
import type { Case } from '../core/types';
import type { CaseStore } from '../storage/caseStore';
import { systemClock, utcDate, type Clock } from '../storage/clock';
import { dailyPostKey } from '../storage/keys';
import {
  createLeaderboardStore,
  type LeaderboardStore,
} from '../storage/leaderboardStore';
import type { RedisLike } from '../storage/redis';
import { createStatsStore, type StatsStore } from '../storage/statsStore';

const MS_PER_DAY = 86_400_000;
const LOCK_PENDING = 'pending';
const EN_STRINGS: Readonly<Record<string, string>> = enCaseStrings;

export type SubmitRecapCommentOptions = CommentSubmissionOptions & {
  id: T1 | T3;
};

export interface SubmittedRecapComment {
  readonly id: string;
  distinguish(makeSticky?: boolean): Promise<void>;
}

/**
 * Minimal subset of `@devvit/web/server`'s `RedditClient` needed to post and
 * pin (distinguish + sticky) the daily recap comment. Real `reddit` satisfies
 * this directly; tests inject a fake client.
 */
export interface DailyRecapRedditClient {
  submitComment(
    options: SubmitRecapCommentOptions,
  ): Promise<SubmittedRecapComment>;
}

export interface CreateDailyRecapDeps {
  redis: RedisLike;
  caseStore: CaseStore;
  reddit: DailyRecapRedditClient;
  subredditId: string;
  subredditName: string;
  statsStore?: StatsStore;
  leaderboardStore?: LeaderboardStore;
  clock?: Clock;
  /** Optional YYYY-MM-DD UTC date override; defaults to `yesterdayUtc(clock)`. */
  date?: string;
}

export type DailyRecapSkippedReason =
  | 'no_post'
  | 'no_players'
  | 'already_posted';

export interface CreateDailyRecapResult {
  posted: boolean;
  skippedReason?: DailyRecapSkippedReason;
  date: string;
  postId: string | undefined;
  commentId: string | undefined;
  pinned?: boolean;
  text?: string;
}

export interface MostWronglyAccused {
  suspectId: string;
  name: string;
  count: number;
}

/** Redis key for daily recap idempotency lock (`daily-recap:{date}`). */
export function dailyRecapKey(date: string): string {
  return `daily-recap:${date}`;
}

/** Return yesterday's UTC `'YYYY-MM-DD'` date relative to `clock`. */
export function yesterdayUtc(clock: Clock = systemClock): string {
  return utcDate(clock.now() - MS_PER_DAY);
}

function lookupEnString(key: string): string {
  const value = EN_STRINGS[key];
  if (value === undefined) {
    throw new Error(`Missing English case string for key "${key}"`);
  }
  return value;
}

function interpolate(
  template: string,
  params: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const replacement = params[name];
    return replacement !== undefined ? String(replacement) : match;
  });
}

function renderEn(
  key: string,
  params: Readonly<Record<string, string | number>> = {},
): string {
  return interpolate(lookupEnString(key), params);
}

/**
 * Find the innocent suspect with the highest wrong-accusation count.
 * Ties break deterministically by suspect order in `dailyCase.suspects`.
 * Returns `null` when no innocent suspect was accused.
 */
export function findMostWronglyAccused(
  dailyCase: Pick<Case, 'culprits' | 'suspects'>,
  stats: Pick<CommunityStats, 'accuseDistribution'>,
): MostWronglyAccused | null {
  const culpritIds = new Set(dailyCase.culprits);
  const countBySuspect = new Map<string, number>();
  for (const entry of stats.accuseDistribution) {
    countBySuspect.set(entry.suspectId, entry.count);
  }

  let best: MostWronglyAccused | null = null;
  for (const suspect of dailyCase.suspects) {
    if (culpritIds.has(suspect.id)) continue;
    const count = countBySuspect.get(suspect.id) ?? 0;
    if (count > 0 && (best === null || count > best.count)) {
      best = {
        suspectId: suspect.id,
        name: suspect.name,
        count,
      };
    }
  }
  return best;
}

/**
 * Build the English daily recap comment from `en/case.json` `case.recap.*`
 * keys (PRD §2.5 US-9, US-10: app recaps use English).
 */
export function buildDailyRecapText(input: {
  dailyCase: Pick<Case, 'caseNo' | 'theme' | 'culprits' | 'suspects'>;
  stats: CommunityStats;
  topDetective: LeaderboardEntry | null;
}): string {
  const { dailyCase, stats, topDetective } = input;
  const themeTitle = lookupEnString(dailyCase.theme.titleKey);
  const header = renderEn('case.recap.header', {
    caseNo: dailyCase.caseNo,
    title: themeTitle,
  });

  const solvedLine = renderEn('case.recap.solved_rate', {
    rate: stats.solvedRate,
    finished: stats.finished,
  });

  const wrongAccused = findMostWronglyAccused(dailyCase, stats);
  const wrongAccuseLine = wrongAccused
    ? renderEn('case.recap.wrong_accuse', {
        suspect: wrongAccused.name,
        count: wrongAccused.count,
      })
    : renderEn('case.recap.no_wrong_accuse');

  let topLine: string;
  if (!topDetective) {
    topLine = renderEn('case.recap.no_top_detective');
  } else if (
    topDetective.elapsedSec !== null &&
    Number.isFinite(topDetective.elapsedSec)
  ) {
    topLine = renderEn('case.recap.top_detective_timed', {
      detective: topDetective.username,
      score: topDetective.score,
      seconds: Math.round(topDetective.elapsedSec),
    });
  } else {
    topLine = renderEn('case.recap.top_detective', {
      detective: topDetective.username,
      score: topDetective.score,
    });
  }

  return [header, '', `- ${solvedLine}`, `- ${wrongAccuseLine}`, `- ${topLine}`].join(
    '\n',
  );
}

/**
 * Post and pin (distinguish + sticky) yesterday's daily case recap comment at
 * 00:05 UTC (PRD §2.5 US-9).
 *
 * Skips cleanly when yesterday has no daily post (`no_post`) or zero players
 * (`no_players`). Idempotent per UTC date via Redis `SET NX` on
 * `daily-recap:{date}`.
 */
export async function createDailyRecap(
  deps: CreateDailyRecapDeps,
): Promise<CreateDailyRecapResult> {
  const clock = deps.clock ?? systemClock;
  const date = deps.date ?? yesterdayUtc(clock);

  const postId = await deps.redis.get(dailyPostKey(date));
  if (!postId || postId === LOCK_PENDING) {
    return {
      posted: false,
      skippedReason: 'no_post',
      date,
      postId: undefined,
      commentId: undefined,
    };
  }

  const dailyCase = await deps.caseStore.getCaseFor({
    subredditId: deps.subredditId,
    subredditName: deps.subredditName,
    date,
  });

  const statsStore = deps.statsStore ?? createStatsStore(deps.redis);
  const stats = await statsStore.get(
    date,
    dailyCase.suspects.map((s) => s.id),
  );

  if (stats.played === 0 && stats.finished === 0) {
    return {
      posted: false,
      skippedReason: 'no_players',
      date,
      postId,
      commentId: undefined,
    };
  }

  const lockKey = dailyRecapKey(date);
  const acquired = await deps.redis.set(lockKey, LOCK_PENDING, { nx: true });
  if (acquired !== 'OK') {
    const existing = await deps.redis.get(lockKey);
    return {
      posted: false,
      skippedReason: 'already_posted',
      date,
      postId,
      commentId: existing && existing !== LOCK_PENDING ? existing : undefined,
    };
  }

  let submittedCommentId: string | undefined;
  try {
    const leaderboardStore =
      deps.leaderboardStore ?? createLeaderboardStore(deps.redis, { clock });
    const topEntries = await leaderboardStore.top('day', 1, { date });
    const topDetective = topEntries[0] ?? null;

    const text = buildDailyRecapText({
      dailyCase,
      stats,
      topDetective,
    });

    const comment = await deps.reddit.submitComment({
      id: postId as T3,
      text,
      runAs: 'APP',
    });
    submittedCommentId = comment.id;

    await comment.distinguish(true);
    await deps.redis.set(lockKey, comment.id);

    return {
      posted: true,
      date,
      postId,
      commentId: comment.id,
      pinned: true,
      text,
    };
  } catch (err) {
    if (submittedCommentId === undefined) {
      await deps.redis.del(lockKey);
    }
    throw err;
  }
}
