import { describe, expect, it } from 'vitest';
import {
  createFixedClock,
  todayUtc,
  utcDate,
  type Clock,
} from '../../src/server/storage/clock';
import {
  caseKey,
  keys,
  leaderboardDayKey,
  leaderboardWeekKey,
  phantomKey,
  postKey,
  sessionKey,
  statsKey,
  userKey,
} from '../../src/server/storage/keys';

describe('storage/keys (PRD §4.3)', () => {
  it('formats all Redis keys exactly per PRD §4.3', () => {
    expect(caseKey('2026-12-01')).toBe('case:2026-12-01');
    expect(postKey('t3_abc123')).toBe('post:t3_abc123');
    expect(sessionKey('2026-12-01', 't2_user42')).toBe('sess:2026-12-01:t2_user42');
    expect(leaderboardDayKey('2026-12-01')).toBe('lb:2026-12-01');
    expect(leaderboardWeekKey('2026-W49')).toBe('lb:week:2026-W49');
    expect(userKey('t2_user42')).toBe('user:t2_user42');
    expect(statsKey('2026-12-01')).toBe('stats:2026-12-01');
    expect(phantomKey('2026-W49')).toBe('phantom:2026-W49');

    expect(keys.case('2026-12-01')).toBe('case:2026-12-01');
    expect(keys.post('t3_abc123')).toBe('post:t3_abc123');
    expect(keys.session('2026-12-01', 't2_user42')).toBe('sess:2026-12-01:t2_user42');
    expect(keys.leaderboardDay('2026-12-01')).toBe('lb:2026-12-01');
    expect(keys.leaderboardWeek('2026-W49')).toBe('lb:week:2026-W49');
    expect(keys.user('t2_user42')).toBe('user:t2_user42');
    expect(keys.stats('2026-12-01')).toBe('stats:2026-12-01');
    expect(keys.phantom('2026-W49')).toBe('phantom:2026-W49');
  });
});

describe('storage/clock', () => {
  it('rolls over UTC date cleanly between 23:59:59.999Z and 00:00:00.000Z', () => {
    const beforeMidnight = Date.parse('2026-12-01T23:59:59.999Z');
    const atMidnight = Date.parse('2026-12-02T00:00:00.000Z');

    expect(atMidnight - beforeMidnight).toBe(1);
    expect(utcDate(beforeMidnight)).toBe('2026-12-01');
    expect(utcDate(atMidnight)).toBe('2026-12-02');
  });

  it('handles year boundary rollover in UTC', () => {
    expect(utcDate(Date.parse('2026-12-31T23:59:59.999Z'))).toBe('2026-12-31');
    expect(utcDate(Date.parse('2027-01-01T00:00:00.000Z'))).toBe('2027-01-01');
  });

  it('supports injectable Clock via createFixedClock and custom clock', () => {
    const fixed = createFixedClock(new Date('2026-12-05T15:30:00.000Z'));
    expect(todayUtc(fixed)).toBe('2026-12-05');

    let nowMs = Date.parse('2026-12-06T23:59:59.999Z');
    const mutableClock: Clock = { now: () => nowMs };
    expect(todayUtc(mutableClock)).toBe('2026-12-06');

    nowMs += 1;
    expect(todayUtc(mutableClock)).toBe('2026-12-07');
  });

  it('throws RangeError for NaN timestamps', () => {
    expect(() => utcDate(Number.NaN)).toThrow(RangeError);
  });
});
