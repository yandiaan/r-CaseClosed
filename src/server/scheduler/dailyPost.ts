import type { SubmitCustomPostOptions, SubredditOptions } from '@devvit/web/server';
import enCaseStrings from '../../shared/i18n/en/case.json';
import type { Case } from '../core/types';
import type { CaseStore } from '../storage/caseStore';
import { systemClock, todayUtc, type Clock } from '../storage/clock';
import { dailyPostKey, postKey } from '../storage/keys';
import type { RedisLike } from '../storage/redis';

export type DailyPostLang = 'en';

export type SubmitDailyPostOptions = Readonly<
  SubredditOptions & SubmitCustomPostOptions
>;

export interface SubmittedPost {
  readonly id: string;
  readonly url?: string;
}

/**
 * Minimal subset of `@devvit/web/server`'s `RedditClient` needed to publish
 * the daily interactive post. Real `reddit` satisfies this directly; tests
 * inject a fake client.
 */
export interface DailyPostRedditClient {
  submitCustomPost(opts: SubmitDailyPostOptions): Promise<SubmittedPost>;
}

export interface CreateDailyPostDeps {
  redis: RedisLike;
  caseStore: CaseStore;
  reddit: DailyPostRedditClient;
  subredditId: string;
  subredditName: string;
  clock?: Clock;
  /** Optional YYYY-MM-DD UTC date override; defaults to `todayUtc(clock)`. */
  date?: string;
}

export interface CreateDailyPostResult {
  created: boolean;
  date: string;
  postId: string | undefined;
  postUrl?: string;
  caseNo?: number;
  title?: string;
}

const EN_STRINGS: Readonly<Record<string, string>> = enCaseStrings;
const LOCK_PENDING = 'pending';

function lookupEnString(key: string): string {
  const value = EN_STRINGS[key];
  if (value === undefined) {
    throw new Error(`Missing English case string for key "${key}"`);
  }
  return value;
}

function interpolate(
  template: string,
  params: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const replacement = params[name];
    return replacement !== undefined ? replacement : match;
  });
}

/**
 * Build the public Reddit post title for a daily case using `en/case.json`.
 * Format: `Case #<n>: <theme title> - <twist name>`.
 * Contains no user data and never mentions any subreddit other than the host.
 */
export function buildDailyPostTitle(
  dailyCase: Pick<Case, 'caseNo' | 'theme' | 'twist'>,
  _lang: DailyPostLang = 'en',
): string {
  const themeTitle = lookupEnString(dailyCase.theme.titleKey);
  const twistName = lookupEnString(dailyCase.twist.nameKey);
  return `Case #${dailyCase.caseNo}: ${themeTitle} - ${twistName}`;
}

/**
 * Plaintext fallback shown on old.reddit.com. Mentions only the host subreddit
 * via `case.theme.<id>.brief` and contains no user data.
 */
export function buildDailyPostFallbackText(
  dailyCase: Pick<Case, 'caseNo' | 'theme' | 'twist' | 'subredditName'>,
  lang: DailyPostLang = 'en',
): string {
  const title = buildDailyPostTitle(dailyCase, lang);
  const briefTemplate = lookupEnString(dailyCase.theme.briefKey);
  const brief = interpolate(briefTemplate, { sub: dailyCase.subredditName });
  return `${title}\n\n${brief}`;
}

/**
 * Create today's interactive case post for the installed subreddit.
 *
 * Idempotent per UTC date via Redis `SET NX` on `daily-post:{date}` so retried
 * cron runs or install + cron overlaps never double-post. On creation, writes
 * `post:{postId} -> date` (PRD §4.3) and records `daily-post:{date} -> postId`.
 */
export async function createDailyPost(
  deps: CreateDailyPostDeps,
): Promise<CreateDailyPostResult> {
  const clock = deps.clock ?? systemClock;
  const date = deps.date ?? todayUtc(clock);
  const lockKey = dailyPostKey(date);

  const acquired = await deps.redis.set(lockKey, LOCK_PENDING, { nx: true });
  if (acquired !== 'OK') {
    const existing = await deps.redis.get(lockKey);
    return {
      created: false,
      date,
      postId: existing && existing !== LOCK_PENDING ? existing : undefined,
    };
  }

  let submittedPostId: string | undefined;
  try {
    const dailyCase = await deps.caseStore.getCaseFor({
      subredditId: deps.subredditId,
      subredditName: deps.subredditName,
      date,
    });

    const title = buildDailyPostTitle(dailyCase, 'en');
    const fallbackText = buildDailyPostFallbackText(dailyCase, 'en');

    const post = await deps.reddit.submitCustomPost({
      subredditName: deps.subredditName,
      title,
      entry: 'default',
      postData: {
        date,
        caseNo: dailyCase.caseNo,
      },
      textFallback: {
        text: fallbackText,
      },
    });
    submittedPostId = post.id;

    await deps.redis.set(postKey(post.id), date);
    await deps.redis.set(lockKey, post.id);

    return {
      created: true,
      date,
      caseNo: dailyCase.caseNo,
      postId: post.id,
      ...(post.url ? { postUrl: post.url } : {}),
      title,
    };
  } catch (err) {
    // Only release the lock if submitCustomPost has not succeeded, so a failed
    // attempt can be retried without risking a duplicate post.
    if (submittedPostId === undefined) {
      await deps.redis.del(lockKey);
    }
    throw err;
  }
}
