import type { PlayerRank } from '../../shared/types/api';
import type { RedditLike } from './reddit';

const RANK_FLAIR_LABELS: Record<PlayerRank, string> = {
  rookie: 'Rookie',
  detective: 'Detective',
  inspector: 'Inspector',
  chief_detective: 'Chief Detective',
};

/**
 * Format user flair text showing detective rank and active streak (US-6).
 * Example: `"Inspector - 5d streak"`.
 */
export function formatDetectiveFlair(rank: PlayerRank, streak: number): string {
  return `${RANK_FLAIR_LABELS[rank]} - ${streak}d streak`;
}

function extractErrorCode(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const raw = (err as { code: unknown }).code;
    if (typeof raw === 'string' && raw.length > 0) {
      return raw;
    }
  }
  return fallback;
}

/**
 * Best-effort user flair application. Never throws if subreddit moderators
 * disabled user flair or the Reddit API rejects the request.
 */
export async function tryApplyDetectiveFlair(params: {
  reddit: RedditLike;
  subredditName: string;
  username: string | undefined;
  userId: string;
  rank: PlayerRank;
  streak: number;
}): Promise<boolean> {
  if (!params.username) {
    console.warn('[flair] skipped setUserFlair: missing username', {
      userId: params.userId,
      code: 'MISSING_USERNAME',
    });
    return false;
  }

  try {
    await params.reddit.setUserFlair({
      subredditName: params.subredditName,
      username: params.username,
      text: formatDetectiveFlair(params.rank, params.streak),
    });
    return true;
  } catch (err) {
    console.warn('[flair] failed to apply user flair', {
      userId: params.userId,
      code: extractErrorCode(err, 'FLAIR_SET_FAILED'),
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Best-effort user flair removal. Never throws if flair is disabled.
 */
export async function tryRemoveDetectiveFlair(params: {
  reddit: RedditLike;
  subredditName: string;
  username: string | undefined;
  userId: string;
}): Promise<boolean> {
  if (!params.username) {
    console.warn('[flair] skipped removeUserFlair: missing username', {
      userId: params.userId,
      code: 'MISSING_USERNAME',
    });
    return false;
  }

  try {
    await params.reddit.removeUserFlair(params.subredditName, params.username);
    return true;
  } catch (err) {
    console.warn('[flair] failed to remove user flair', {
      userId: params.userId,
      code: extractErrorCode(err, 'FLAIR_REMOVE_FAILED'),
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
