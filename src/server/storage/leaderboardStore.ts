import type {
  LeaderboardEntry,
  LeaderboardScope,
  PlayerRank,
} from '../../shared/types/api';
import { isDetectiveId, type DetectiveId } from '../../shared/types/detective';
import { isoWeek, parseUtcDateMs, rankFromSolved } from '../core/progression';
import { systemClock, todayUtc, type Clock } from './clock';
import {
  leaderboardDayKey,
  leaderboardDayMetaKey,
  leaderboardSeqKey,
  leaderboardSubmittedKey,
  leaderboardWeekKey,
  leaderboardWeekMetaKey,
  userKey,
} from './keys';
import type { RedisLike } from './redis';

const SCORE_TIE_LIMIT = 10_000;

export interface LeaderboardSubmitOptions {
  suspicious: boolean;
  elapsedSec?: number | null;
}

export interface LeaderboardSubmitResult {
  submitted: boolean;
}

export interface LeaderboardQueryOptions {
  date?: string;
  currentUserId?: string;
}

export interface LeaderboardStore {
  submit(
    date: string,
    userId: string,
    username: string,
    score: number,
    options: LeaderboardSubmitOptions,
  ): Promise<LeaderboardSubmitResult>;
  top(
    scope: LeaderboardScope,
    n: number,
    options?: LeaderboardQueryOptions,
  ): Promise<LeaderboardEntry[]>;
  me(
    scope: LeaderboardScope,
    userId: string,
    options?: Pick<LeaderboardQueryOptions, 'date'>,
  ): Promise<LeaderboardEntry | null>;
}

export interface LeaderboardStoreOptions {
  clock?: Clock;
}

interface StoredMeta {
  username: string;
  elapsedSec: number | null;
  seq: number;
}

function parseMeta(raw: string | null | undefined, fallbackUserId: string): StoredMeta {
  if (!raw) {
    return { username: fallbackUserId, elapsedSec: null, seq: Number.MAX_SAFE_INTEGER };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredMeta>;
    return {
      username: typeof parsed.username === 'string' && parsed.username.length > 0
        ? parsed.username
        : fallbackUserId,
      elapsedSec: typeof parsed.elapsedSec === 'number' ? parsed.elapsedSec : null,
      seq: typeof parsed.seq === 'number' ? parsed.seq : Number.MAX_SAFE_INTEGER,
    };
  } catch {
    return { username: fallbackUserId, elapsedSec: null, seq: Number.MAX_SAFE_INTEGER };
  }
}

function parseProfileSummary(raw: Record<string, string>): {
  avatarId?: DetectiveId;
  playerRank: PlayerRank;
  streak: number;
} {
  const solved = Number(raw.solved ?? '0');
  const streak = Number(raw.streak ?? '0');
  return {
    ...(isDetectiveId(raw.avatarId) && { avatarId: raw.avatarId }),
    playerRank: rankFromSolved(Number.isSafeInteger(solved) && solved > 0 ? solved : 0),
    streak: Number.isSafeInteger(streak) && streak > 0 ? streak : 0,
  };
}

function resolveScopeKeys(
  scope: LeaderboardScope,
  date: string,
): { zsetKey: string; metaKey: string } {
  parseUtcDateMs(date);
  if (scope === 'day') {
    return {
      zsetKey: leaderboardDayKey(date),
      metaKey: leaderboardDayMetaKey(date),
    };
  }
  const week = isoWeek(date);
  return {
    zsetKey: leaderboardWeekKey(week),
    metaKey: leaderboardWeekMetaKey(week),
  };
}

/**
 * Redis sorted-set leaderboard store for daily (`lb:{date}`) and weekly
 * (`lb:week:{isoWeek}`) rankings (PRD §4.3, §4.6).
 */
export function createLeaderboardStore(
  redis: RedisLike,
  options: LeaderboardStoreOptions = {},
): LeaderboardStore {
  const clock = options.clock ?? systemClock;

  return {
    async submit(
      date: string,
      userId: string,
      username: string,
      score: number,
      submitOptions: LeaderboardSubmitOptions,
    ): Promise<LeaderboardSubmitResult> {
      parseUtcDateMs(date);
      if (!userId || userId.trim().length === 0) {
        throw new RangeError('userId must be a non-empty string');
      }
      if (!username || username.trim().length === 0) {
        throw new RangeError('username must be a non-empty string');
      }
      if (!Number.isFinite(score) || score < 0) {
        throw new RangeError(`score must be a finite non-negative number, got ${score}`);
      }

      // PRD §4.6: accuses < 15s after start are flagged suspicious and excluded.
      if (submitOptions.suspicious) {
        return { submitted: false };
      }

      const marker = await redis.set(leaderboardSubmittedKey(date, userId), '1', {
        nx: true,
      });
      if (marker !== 'OK') {
        return { submitted: false };
      }

      const week = isoWeek(date);
      const seq = await redis.incrBy(leaderboardSeqKey(), 1);
      const elapsedSec =
        submitOptions.elapsedSec === undefined ? null : submitOptions.elapsedSec;

      await redis.zAdd(leaderboardDayKey(date), { member: userId, score });
      await redis.zIncrBy(leaderboardWeekKey(week), userId, score);

      const dayMeta: StoredMeta = { username, elapsedSec, seq };
      await redis.hSet(leaderboardDayMetaKey(date), {
        [userId]: JSON.stringify(dayMeta),
      });

      const weekMetaKey = leaderboardWeekMetaKey(week);
      const existingWeekMetaRaw = await redis.hGet(weekMetaKey, userId);
      const prevWeekSeq = existingWeekMetaRaw
        ? parseMeta(existingWeekMetaRaw, userId).seq
        : undefined;
      const weekSeq =
        prevWeekSeq !== undefined && score === 0 ? prevWeekSeq : seq;
      const weekMeta: StoredMeta = {
        username,
        elapsedSec: null,
        seq: weekSeq,
      };
      await redis.hSet(weekMetaKey, {
        [userId]: JSON.stringify(weekMeta),
      });

      return { submitted: true };
    },

    async top(
      scope: LeaderboardScope,
      n: number,
      queryOptions?: LeaderboardQueryOptions,
    ): Promise<LeaderboardEntry[]> {
      if (!Number.isFinite(n) || n <= 0) {
        return [];
      }
      const limit = Math.floor(n);
      const date = queryOptions?.date ?? todayUtc(clock);
      const currentUserId = queryOptions?.currentUserId;
      const { zsetKey, metaKey } = resolveScopeKeys(scope, date);

      const initial = await redis.zRange(zsetKey, 0, limit - 1, {
        reverse: true,
        by: 'rank',
      });
      if (initial.length === 0) {
        return [];
      }

      const boundaryScore = initial[initial.length - 1]!.score;
      const tiedAtBoundary = await redis.zRange(
        zsetKey,
        boundaryScore,
        boundaryScore,
        {
          by: 'score',
          limit: { offset: 0, count: SCORE_TIE_LIMIT },
        },
      );

      // Merge strictly higher items from `initial` with all boundary-tied items
      // so every tie tier is re-sorted by (score desc, earlier submit asc).
      const candidatesById = new Map<string, { member: string; score: number }>();
      for (const item of initial) {
        if (item.score > boundaryScore) {
          candidatesById.set(item.member, item);
        }
      }
      for (const item of tiedAtBoundary) {
        candidatesById.set(item.member, item);
      }
      const candidates = Array.from(candidatesById.values());

      const rawMetas = await redis.hMGet(
        metaKey,
        candidates.map((c) => c.member),
      );
      const enriched = candidates.map((c, idx) => ({
        member: c.member,
        score: c.score,
        meta: parseMeta(rawMetas[idx], c.member),
      }));

      enriched.sort((a, b) => {
        if (a.score !== b.score) return b.score - a.score;
        if (a.meta.seq !== b.meta.seq) return a.meta.seq - b.meta.seq;
        if (a.member < b.member) return -1;
        if (a.member > b.member) return 1;
        return 0;
      });

      const topSlice = enriched.slice(0, limit);
      const profiles = await Promise.all(
        topSlice.map((entry) => redis.hGetAll(userKey(entry.member))),
      );

      return topSlice.map((entry, idx) => {
        const summary = parseProfileSummary(profiles[idx] ?? {});
        return {
          rank: idx + 1,
          username: entry.meta.username,
          score: entry.score,
          elapsedSec: scope === 'day' ? entry.meta.elapsedSec : null,
          ...summary,
          isCurrentUser: currentUserId !== undefined && entry.member === currentUserId,
        };
      });
    },

    async me(
      scope: LeaderboardScope,
      userId: string,
      queryOptions?: Pick<LeaderboardQueryOptions, 'date'>,
    ): Promise<LeaderboardEntry | null> {
      if (!userId || userId.trim().length === 0) {
        return null;
      }
      const date = queryOptions?.date ?? todayUtc(clock);
      const { zsetKey, metaKey } = resolveScopeKeys(scope, date);

      const myScore = await redis.zScore(zsetKey, userId);
      if (myScore === undefined) {
        return null;
      }

      const [totalCard, tied, profileRaw] = await Promise.all([
        redis.zCard(zsetKey),
        redis.zRange(zsetKey, myScore, myScore, {
          by: 'score',
          limit: { offset: 0, count: SCORE_TIE_LIMIT },
        }),
        redis.hGetAll(userKey(userId)),
      ]);

      if (tied.length === 0) {
        return null;
      }

      const lastTiedMember = tied[tied.length - 1]!.member;
      const lastRank = await redis.zRank(zsetKey, lastTiedMember);
      const strictlyHigherCount =
        lastRank !== undefined ? Math.max(0, totalCard - 1 - lastRank) : 0;

      const rawMetas = await redis.hMGet(
        metaKey,
        tied.map((t) => t.member),
      );
      const tiedWithMeta = tied.map((t, idx) => ({
        member: t.member,
        meta: parseMeta(rawMetas[idx], t.member),
      }));

      tiedWithMeta.sort((a, b) => {
        if (a.meta.seq !== b.meta.seq) return a.meta.seq - b.meta.seq;
        if (a.member < b.member) return -1;
        if (a.member > b.member) return 1;
        return 0;
      });

      const tieIndex = tiedWithMeta.findIndex((t) => t.member === userId);
      if (tieIndex < 0) {
        return null;
      }

      const myMeta = tiedWithMeta[tieIndex]!.meta;
      const summary = parseProfileSummary(profileRaw);

      return {
        rank: strictlyHigherCount + tieIndex + 1,
        username: myMeta.username,
        score: myScore,
        elapsedSec: scope === 'day' ? myMeta.elapsedSec : null,
        ...summary,
        isCurrentUser: true,
      };
    },
  };
}
