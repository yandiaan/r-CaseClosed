import type {
  CaseOutcome,
  LanguageCode,
  PlayerRank,
} from '../../shared/types/api';
import { isDetectiveId, type DetectiveId } from '../../shared/types/detective';
import {
  applyProgressionOutcome,
  parseUtcDateMs,
  rankFromSolved,
} from '../core/progression';
import { profileDoneMarkerKey, userKey } from './keys';
import type { RedisLike } from './redis';

export interface StoredProfile {
  lang: LanguageCode;
  flairOptIn: boolean;
  avatarId?: DetectiveId;
  streak: number;
  best: number;
  lastDate: string | null;
  solved: number;
  perfect: number;
  rank: PlayerRank;
}

export interface ProfileSettingsPatch {
  lang?: LanguageCode | null;
  flairOptIn?: boolean | null;
  avatarId?: DetectiveId;
}

export interface ProfileStore {
  get(userId: string): Promise<StoredProfile>;
  setSettings(
    userId: string,
    patch: ProfileSettingsPatch,
  ): Promise<StoredProfile>;
  applyFinished(
    userId: string,
    date: string,
    outcome: CaseOutcome,
  ): Promise<StoredProfile>;
}

function parseNonNegInt(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 0;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return 0;
  return parsed;
}

function parseLanguage(raw: string | undefined): LanguageCode {
  return raw === 'id' ? 'id' : 'en';
}

function parseProfileHash(raw: Record<string, string>): StoredProfile {
  const solved = parseNonNegInt(raw.solved);
  return {
    lang: parseLanguage(raw.lang),
    ...(isDetectiveId(raw.avatarId) && { avatarId: raw.avatarId }),
    flairOptIn: raw.flairOptIn === 'true' || raw.flairOptIn === '1',
    streak: parseNonNegInt(raw.streak),
    best: parseNonNegInt(raw.best),
    lastDate: raw.lastDate && raw.lastDate.length > 0 ? raw.lastDate : null,
    solved,
    perfect: parseNonNegInt(raw.perfect),
    rank: rankFromSolved(solved),
  };
}

function assertValidUserId(userId: string): void {
  if (typeof userId !== 'string' || userId.trim().length === 0) {
    throw new RangeError('userId must be a non-empty string');
  }
}

/**
 * Redis hash-backed player profile store keyed by `user:{userId}` (PRD §4.3).
 */
export function createProfileStore(redis: RedisLike): ProfileStore {
  return {
    async get(userId: string): Promise<StoredProfile> {
      assertValidUserId(userId);
      const raw = await redis.hGetAll(userKey(userId));
      return parseProfileHash(raw);
    },

    async setSettings(
      userId: string,
      patch: ProfileSettingsPatch,
    ): Promise<StoredProfile> {
      assertValidUserId(userId);
      const updates: Record<string, string> = {};

      if (patch.lang !== undefined && patch.lang !== null) {
        if (patch.lang !== 'en' && patch.lang !== 'id') {
          throw new RangeError(`Unsupported language code "${String(patch.lang)}"`);
        }
        updates.lang = patch.lang;
      }

      if (patch.flairOptIn !== undefined && patch.flairOptIn !== null) {
        if (typeof patch.flairOptIn !== 'boolean') {
          throw new RangeError('flairOptIn must be a boolean');
        }
        updates.flairOptIn = patch.flairOptIn ? 'true' : 'false';
      }

      if (patch.avatarId !== undefined) {
        if (!isDetectiveId(patch.avatarId)) throw new RangeError('Unsupported detective');
        updates.avatarId = patch.avatarId;
      }

      if (Object.keys(updates).length > 0) {
        await redis.hSet(userKey(userId), updates);
      }

      return this.get(userId);
    },

    async applyFinished(
      userId: string,
      date: string,
      outcome: CaseOutcome,
    ): Promise<StoredProfile> {
      assertValidUserId(userId);
      parseUtcDateMs(date);

      const current = await this.get(userId);
      if (current.lastDate === date) {
        return current;
      }

      const marker = await redis.set(profileDoneMarkerKey(userId, date), '1', {
        nx: true,
      });
      if (marker !== 'OK') {
        return this.get(userId);
      }

      // Re-read after acquiring the per-(user, date) lock to avoid stale reads
      // when another day's update happened concurrently.
      const latest = await this.get(userId);
      const next = applyProgressionOutcome(latest, date, outcome);
      if (!next.applied) {
        return latest;
      }

      await redis.hSet(userKey(userId), {
        streak: String(next.streak),
        best: String(next.best),
        lastDate: next.lastDate ?? '',
        solved: String(next.solved),
        perfect: String(next.perfect),
      });

      return {
        ...latest,
        streak: next.streak,
        best: next.best,
        lastDate: next.lastDate,
        solved: next.solved,
        perfect: next.perfect,
        rank: next.rank,
      };
    },
  };
}
