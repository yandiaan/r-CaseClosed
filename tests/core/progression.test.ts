import { describe, expect, it } from 'vitest';
import {
  applyProgressionOutcome,
  isConsecutiveUtcDay,
  isoWeek,
  rankFromSolved,
  updateStreak,
} from '../../src/server/core/progression';

describe('core/progression', () => {
  describe('rankFromSolved (US-6 thresholds)', () => {
    it('maps solved count across all rank thresholds', () => {
      expect(rankFromSolved(-1)).toBe('rookie');
      expect(rankFromSolved(0)).toBe('rookie');
      expect(rankFromSolved(4)).toBe('rookie');
      expect(rankFromSolved(5)).toBe('detective');
      expect(rankFromSolved(14)).toBe('detective');
      expect(rankFromSolved(15)).toBe('inspector');
      expect(rankFromSolved(39)).toBe('inspector');
      expect(rankFromSolved(40)).toBe('chief_detective');
      expect(rankFromSolved(120)).toBe('chief_detective');
    });
  });

  describe('updateStreak & applyProgressionOutcome', () => {
    it('starts at 1 on first finish and increments across consecutive UTC days', () => {
      const first = updateStreak({ streak: 0, best: 0, lastDate: null }, '2026-11-30');
      expect(first).toEqual({
        streak: 1,
        best: 1,
        lastDate: '2026-11-30',
        changed: true,
      });

      // Across month boundary Nov -> Dec
      const second = updateStreak(first, '2026-12-01');
      expect(second).toEqual({
        streak: 2,
        best: 2,
        lastDate: '2026-12-01',
        changed: true,
      });
    });

    it('increments across year boundary (2026-12-31 -> 2027-01-01) and leap day', () => {
      const dec31 = updateStreak({ streak: 4, best: 4, lastDate: '2026-12-30' }, '2026-12-31');
      expect(dec31.streak).toBe(5);
      expect(dec31.best).toBe(5);

      const jan01 = updateStreak(dec31, '2027-01-01');
      expect(jan01.streak).toBe(6);
      expect(jan01.best).toBe(6);

      expect(isConsecutiveUtcDay('2024-02-28', '2024-02-29')).toBe(true);
      expect(isConsecutiveUtcDay('2024-02-29', '2024-03-01')).toBe(true);
      expect(isConsecutiveUtcDay('2026-02-28', '2026-03-01')).toBe(true);
    });

    it('resets streak to 1 after a gap while preserving best', () => {
      const afterGap = updateStreak(
        { streak: 7, best: 10, lastDate: '2026-12-01' },
        '2026-12-03',
      );
      expect(afterGap).toEqual({
        streak: 1,
        best: 10,
        lastDate: '2026-12-03',
        changed: true,
      });
    });

    it('is idempotent when called twice for the same date', () => {
      const once = applyProgressionOutcome(
        { streak: 2, best: 5, lastDate: '2026-12-01', solved: 4, perfect: 1 },
        '2026-12-02',
        'PERFECT',
      );
      expect(once).toEqual({
        streak: 3,
        best: 5,
        lastDate: '2026-12-02',
        solved: 5,
        perfect: 2,
        rank: 'detective',
        applied: true,
      });

      const twice = applyProgressionOutcome(once, '2026-12-02', 'PERFECT');
      expect(twice).toEqual({
        ...once,
        applied: false,
      });
    });

    it('counts streak on COLD_CASE without incrementing solved or perfect (PRD §2.4)', () => {
      const next = applyProgressionOutcome(
        { streak: 3, best: 3, lastDate: '2026-12-01', solved: 4, perfect: 2 },
        '2026-12-02',
        'COLD_CASE',
      );
      expect(next).toEqual({
        streak: 4,
        best: 4,
        lastDate: '2026-12-02',
        solved: 4,
        perfect: 2,
        rank: 'rookie',
        applied: true,
      });
    });

    it('rejects invalid calendar dates', () => {
      expect(() => updateStreak({ streak: 0, best: 0, lastDate: null }, '2026-02-29')).toThrow(
        RangeError,
      );
      expect(() => isoWeek('not-a-date')).toThrow(RangeError);
    });
  });

  describe('isoWeek', () => {
    it('computes ISO week strings across year boundaries (2026-12-31 vs 2027-01-04)', () => {
      expect(isoWeek('2026-12-01')).toBe('2026-W49');
      expect(isoWeek('2026-12-27')).toBe('2026-W52');
      expect(isoWeek('2026-12-28')).toBe('2026-W53');
      expect(isoWeek('2026-12-31')).toBe('2026-W53');
      expect(isoWeek('2027-01-01')).toBe('2026-W53');
      expect(isoWeek('2027-01-03')).toBe('2026-W53');
      expect(isoWeek('2027-01-04')).toBe('2027-W01');
      // 2025-12-29 is Monday of 2026-W01
      expect(isoWeek('2025-12-28')).toBe('2025-W52');
      expect(isoWeek('2025-12-29')).toBe('2026-W01');
      expect(isoWeek('2026-01-04')).toBe('2026-W01');
    });
  });
});
