import type { CommunityStats } from '../../shared/types/api';
import type { SessionRecord } from '../core/engine';
import { parseUtcDateMs } from '../core/progression';
import type { Case } from '../core/types';
import { systemClock, type Clock } from './clock';
import { finishCaseMarkerKey, suspiciousKey } from './keys';
import {
  createLeaderboardStore,
  type LeaderboardStore,
} from './leaderboardStore';
import {
  createProfileStore,
  type ProfileStore,
  type StoredProfile,
} from './profileStore';
import { createDevvitRedisAdapter, type RedisLike } from './redis';
import { createStatsStore, type StatsStore } from './statsStore';

export interface FinishCaseDeps {
  redis: RedisLike;
  clock?: Clock;
  profileStore?: ProfileStore;
  leaderboardStore?: LeaderboardStore;
  statsStore?: StatsStore;
}

export interface FinishCaseInput {
  date: string;
  userId: string;
  username: string;
  session: SessionRecord;
  case: Case;
  redis?: RedisLike;
  clock?: Clock;
  profileStore?: ProfileStore;
  leaderboardStore?: LeaderboardStore;
  statsStore?: StatsStore;
}

export interface FinishCaseResult {
  applied: boolean;
  profile: StoredProfile;
  leaderboardSubmitted: boolean;
  rankInSub: number | null;
  communityStats: CommunityStats;
}

export interface FinishCaseHandler {
  onCaseFinished(input: FinishCaseInput): Promise<FinishCaseResult>;
}

function resolveDeps(
  input: FinishCaseInput,
  deps?: FinishCaseDeps,
): {
  redis: RedisLike;
  profileStore: ProfileStore;
  leaderboardStore: LeaderboardStore;
  statsStore: StatsStore;
} {
  const redis =
    deps?.redis ?? input.redis ?? createDevvitRedisAdapter();
  const clock = deps?.clock ?? input.clock ?? systemClock;
  return {
    redis,
    profileStore:
      deps?.profileStore ?? input.profileStore ?? createProfileStore(redis),
    leaderboardStore:
      deps?.leaderboardStore ??
      input.leaderboardStore ??
      createLeaderboardStore(redis, { clock }),
    statsStore: deps?.statsStore ?? input.statsStore ?? createStatsStore(redis),
  };
}

/**
 * Finalize a finished case across profile, leaderboard, and community stats
 * exactly once per `(date, userId)` using a `SET NX` marker key.
 */
export async function onCaseFinished(
  input: FinishCaseInput,
  deps?: FinishCaseDeps,
): Promise<FinishCaseResult> {
  const { date, userId, username, session, case: c } = input;
  parseUtcDateMs(date);
  if (!userId || userId.trim().length === 0) {
    throw new RangeError('userId must be a non-empty string');
  }
  if (!username || username.trim().length === 0) {
    throw new RangeError('username must be a non-empty string');
  }
  if (!session.done || session.result === null) {
    throw new Error('Cannot finalize case: session is not finished');
  }

  const { redis, profileStore, leaderboardStore, statsStore } = resolveDeps(
    input,
    deps,
  );
  const suspectIds = c.suspects.map((sus) => sus.id);
  const result = session.result;
  const eligibleForLeaderboard =
    result.outcome !== 'COLD_CASE' && !result.flaggedFast;

  const marker = await redis.set(finishCaseMarkerKey(date, userId), '1', {
    nx: true,
  });
  if (marker !== 'OK') {
    const [profile, meEntry, communityStats] = await Promise.all([
      profileStore.get(userId),
      eligibleForLeaderboard
        ? leaderboardStore.me('day', userId, { date })
        : Promise.resolve(null),
      statsStore.get(date, suspectIds),
    ]);
    return {
      applied: false,
      profile,
      leaderboardSubmitted: false,
      rankInSub: meEntry?.rank ?? null,
      communityStats,
    };
  }

  const profile = await profileStore.applyFinished(userId, date, result.outcome);

  if (result.flaggedFast) {
    await redis.hSet(suspiciousKey(date), {
      [userId]: JSON.stringify({
        username,
        elapsedSec: result.elapsedSec,
        outcome: result.outcome,
        score: result.score,
        finishedAt: session.finishedAt,
      }),
    });
  }

  let leaderboardSubmitted = false;
  if (result.outcome !== 'COLD_CASE') {
    const submitRes = await leaderboardStore.submit(
      date,
      userId,
      username,
      result.score,
      {
        suspicious: result.flaggedFast,
        elapsedSec: result.elapsedSec,
      },
    );
    leaderboardSubmitted = submitRes.submitted;
  }

  await statsStore.incPlayed(date, userId);
  for (const action of session.log) {
    if (action.type === 'accuse') {
      await statsStore.recordAccuse(date, action.culpritIds);
    }
  }
  await statsStore.recordFinished(date, result.outcome);

  const [meEntry, communityStats] = await Promise.all([
    eligibleForLeaderboard
      ? leaderboardStore.me('day', userId, { date })
      : Promise.resolve(null),
    statsStore.get(date, suspectIds),
  ]);

  return {
    applied: true,
    profile,
    leaderboardSubmitted,
    rankInSub: meEntry?.rank ?? null,
    communityStats,
  };
}

export function createFinishCase(deps: FinishCaseDeps): FinishCaseHandler {
  return {
    onCaseFinished: (input) => onCaseFinished(input, deps),
  };
}
