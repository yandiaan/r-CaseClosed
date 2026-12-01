import type { CaseOutcome, PlayerRank } from '../../shared/types/api';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export const RANK_THRESHOLDS: ReadonlyArray<{
  minSolved: number;
  rank: PlayerRank;
}> = [
  { minSolved: 40, rank: 'chief_detective' },
  { minSolved: 15, rank: 'inspector' },
  { minSolved: 5, rank: 'detective' },
  { minSolved: 0, rank: 'rookie' },
] as const;

export interface StreakInput {
  streak: number;
  best: number;
  lastDate: string | null;
}

export interface StreakResult {
  streak: number;
  best: number;
  lastDate: string;
  changed: boolean;
}

export interface ProgressionState {
  streak: number;
  best: number;
  lastDate: string | null;
  solved: number;
  perfect: number;
}

export interface ProgressionUpdateResult extends ProgressionState {
  rank: PlayerRank;
  applied: boolean;
}

/**
 * Parse a strict UTC `'YYYY-MM-DD'` date string into UTC midnight epoch ms.
 */
export function parseUtcDateMs(date: string): number {
  const match = DATE_PATTERN.exec(date);
  if (!match) {
    throw new RangeError(`Invalid UTC date format "${date}"; expected YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date "${date}"`);
  }
  return ms;
}

/**
 * Return true iff `nextDate` is exactly one UTC calendar day after `prevDate`.
 */
export function isConsecutiveUtcDay(prevDate: string, nextDate: string): boolean {
  return parseUtcDateMs(nextDate) - parseUtcDateMs(prevDate) === MS_PER_DAY;
}

/**
 * Compute detective rank from solved case count per US-6:
 * Rookie (0), Detective (5), Inspector (15), Chief Detective (40).
 */
export function rankFromSolved(solvedCount: number): PlayerRank {
  if (!Number.isFinite(solvedCount) || solvedCount <= 0) {
    return 'rookie';
  }
  for (const tier of RANK_THRESHOLDS) {
    if (solvedCount >= tier.minSolved) {
      return tier.rank;
    }
  }
  return 'rookie';
}

/**
 * Update daily streak for a finished case on `date` (YYYY-MM-DD UTC).
 * Increments by +1 on consecutive UTC days, resets to 1 otherwise,
 * and is idempotent when called again for the same `lastDate`.
 */
export function updateStreak(
  current: StreakInput,
  date: string,
): StreakResult {
  parseUtcDateMs(date);

  if (current.lastDate === date) {
    return {
      streak: current.streak,
      best: current.best,
      lastDate: date,
      changed: false,
    };
  }

  const nextStreak =
    current.lastDate !== null && isConsecutiveUtcDay(current.lastDate, date)
      ? current.streak + 1
      : 1;
  const nextBest = Math.max(current.best, nextStreak);

  return {
    streak: nextStreak,
    best: nextBest,
    lastDate: date,
    changed: true,
  };
}

/**
 * Apply a finished case outcome to a player's progression state.
 * Streak counts even on `COLD_CASE` (PRD §2.4); `solved` increments on
 * `CASE_CLOSED` or `PERFECT`; `perfect` increments on `PERFECT`.
 */
export function applyProgressionOutcome(
  current: ProgressionState,
  date: string,
  outcome: CaseOutcome,
): ProgressionUpdateResult {
  const streakResult = updateStreak(current, date);
  if (!streakResult.changed) {
    return {
      ...current,
      rank: rankFromSolved(current.solved),
      applied: false,
    };
  }

  const isSolved = outcome === 'CASE_CLOSED' || outcome === 'PERFECT';
  const isPerfect = outcome === 'PERFECT';
  const solved = current.solved + (isSolved ? 1 : 0);
  const perfect = current.perfect + (isPerfect ? 1 : 0);

  return {
    streak: streakResult.streak,
    best: streakResult.best,
    lastDate: streakResult.lastDate,
    solved,
    perfect,
    rank: rankFromSolved(solved),
    applied: true,
  };
}

/**
 * Compute ISO-8601 week identifier `'YYYY-Www'` for a UTC `'YYYY-MM-DD'` date.
 */
export function isoWeek(date: string): string {
  const ms = parseUtcDateMs(date);
  const d = new Date(ms);
  const dayNum = d.getUTCDay() || 7;
  // Move to Thursday in current ISO week to determine the ISO week-numbering year.
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const isoYear = d.getUTCFullYear();
  const yearStartMs = Date.UTC(isoYear, 0, 1);
  const weekNo = Math.ceil(((d.getTime() - yearStartMs) / MS_PER_DAY + 1) / 7);
  return `${String(isoYear).padStart(4, '0')}-W${String(weekNo).padStart(2, '0')}`;
}
