import type {
  CaseOutcome,
  CommunityStats,
  SuspectAccuseStat,
} from '../../shared/types/api';
import { parseUtcDateMs } from '../core/progression';
import { statsKey, statsPlayedMarkerKey } from './keys';
import type { RedisLike } from './redis';

const ACCUSE_FIELD_PREFIX = 'accuse:';

export interface StatsStore {
  incPlayed(date: string, userId: string): Promise<boolean>;
  recordAccuse(date: string, suspectIds: readonly string[]): Promise<void>;
  recordFinished(date: string, outcome: CaseOutcome): Promise<void>;
  incShares(date: string): Promise<number>;
  get(date: string, suspectIds?: readonly string[]): Promise<CommunityStats>;
}

function parseNonNegInt(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 0;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return 0;
  return parsed;
}

function toIntPercent(part: number, total: number): number {
  if (total <= 0 || part <= 0) return 0;
  return Math.min(100, Math.round((part / total) * 100));
}

/**
 * Redis hash-backed daily community statistics store keyed by `stats:{date}` (PRD §4.3).
 */
export function createStatsStore(redis: RedisLike): StatsStore {
  return {
    async incPlayed(date: string, userId: string): Promise<boolean> {
      parseUtcDateMs(date);
      if (!userId || userId.trim().length === 0) {
        throw new RangeError('userId must be a non-empty string');
      }
      const marker = await redis.set(statsPlayedMarkerKey(date, userId), '1', {
        nx: true,
      });
      if (marker !== 'OK') {
        return false;
      }
      await redis.hIncrBy(statsKey(date), 'played', 1);
      return true;
    },

    async recordAccuse(
      date: string,
      suspectIds: readonly string[],
    ): Promise<void> {
      parseUtcDateMs(date);
      const key = statsKey(date);
      for (const suspectId of suspectIds) {
        if (!suspectId || suspectId.trim().length === 0) {
          throw new RangeError('suspectId must be a non-empty string');
        }
        await redis.hIncrBy(key, `${ACCUSE_FIELD_PREFIX}${suspectId}`, 1);
      }
    },

    async recordFinished(date: string, outcome: CaseOutcome): Promise<void> {
      parseUtcDateMs(date);
      const key = statsKey(date);
      await redis.hIncrBy(key, 'finished', 1);
      if (outcome === 'CASE_CLOSED' || outcome === 'PERFECT') {
        await redis.hIncrBy(key, 'solved', 1);
      }
      if (outcome === 'PERFECT') {
        await redis.hIncrBy(key, 'perfect', 1);
      }
    },

    async incShares(date: string): Promise<number> {
      parseUtcDateMs(date);
      return redis.hIncrBy(statsKey(date), 'shares', 1);
    },

    async get(
      date: string,
      suspectIds?: readonly string[],
    ): Promise<CommunityStats> {
      parseUtcDateMs(date);
      const raw = await redis.hGetAll(statsKey(date));

      const played = parseNonNegInt(raw.played);
      const finished = parseNonNegInt(raw.finished);
      const solved = parseNonNegInt(raw.solved);
      const perfectCount = parseNonNegInt(raw.perfect);
      const solvedRate = toIntPercent(solved, finished);

      const accuseCounts = new Map<string, number>();
      let totalAccusations = 0;
      for (const [field, val] of Object.entries(raw)) {
        if (!field.startsWith(ACCUSE_FIELD_PREFIX)) continue;
        const suspectId = field.slice(ACCUSE_FIELD_PREFIX.length);
        const count = parseNonNegInt(val);
        accuseCounts.set(suspectId, count);
        totalAccusations += count;
      }

      const orderedSuspectIds = suspectIds
        ? [...suspectIds]
        : Array.from(accuseCounts.keys()).sort();

      const accuseDistribution: SuspectAccuseStat[] = orderedSuspectIds.map(
        (suspectId) => {
          const count = accuseCounts.get(suspectId) ?? 0;
          return {
            suspectId,
            count,
            percentage: toIntPercent(count, totalAccusations),
          };
        },
      );

      return {
        played,
        finished,
        solvedRate,
        perfectCount,
        accuseDistribution,
      };
    },
  };
}
