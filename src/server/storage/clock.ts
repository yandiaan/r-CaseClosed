/**
 * Injectable UTC clock utilities for daily rollover and deterministic tests.
 */

export interface Clock {
  now(): number;
}

export const systemClock: Clock = {
  now: () => Date.now(),
};

export function createFixedClock(nowMs: number | Date): Clock {
  const fixed = typeof nowMs === 'number' ? nowMs : nowMs.getTime();
  return {
    now: () => fixed,
  };
}

/**
 * Format a UTC epoch millisecond timestamp as `'YYYY-MM-DD'`.
 */
export function utcDate(nowMs: number = systemClock.now()): string {
  const date = new Date(nowMs);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid timestamp: ${nowMs}`);
  }
  const year = date.getUTCFullYear().toString().padStart(4, '0');
  const month = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = date.getUTCDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Convenience helper returning the current UTC `'YYYY-MM-DD'` date from a Clock.
 */
export function todayUtc(clock: Clock = systemClock): string {
  return utcDate(clock.now());
}
