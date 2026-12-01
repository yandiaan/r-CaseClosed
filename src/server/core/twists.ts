import type { TwistId, TwistInfo } from './types';

const LAUNCH_EPOCH_UTC = Date.UTC(2026, 11, 1); // 2026-12-01 UTC
const MS_PER_DAY = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ParsedUtcDate {
  year: number;
  month: number;
  day: number;
  utcMs: number;
  /** 0 = Sunday, 1 = Monday, ..., 6 = Saturday */
  weekday: number;
}

/** Parse and validate a YYYY-MM-DD UTC date string. */
export function parseUtcDate(date: string): ParsedUtcDate {
  const match = DATE_RE.exec(date);
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD UTC date: "${date}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const d = new Date(utcMs);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: "${date}"`);
  }
  return {
    year,
    month,
    day,
    utcMs,
    weekday: d.getUTCDay(),
  };
}

/** Compute 1-based case number as days since 2026-12-01 UTC. */
export function computeCaseNo(date: string): number {
  const { utcMs } = parseUtcDate(date);
  const diffDays = Math.floor((utcMs - LAUNCH_EPOCH_UTC) / MS_PER_DAY);
  return Math.max(1, diffDays + 1);
}

const TWIST_SPECS: Record<TwistId, Omit<TwistInfo, 'nameKey' | 'descKey'>> = {
  mon_warmup: {
    id: 'mon_warmup',
    suspectCount: 3,
    culpritCount: 1,
    fakeEvidenceCount: 0,
    timeAttack: false,
    scoreMultiplier: 1,
  },
  tue_fake_evidence: {
    id: 'tue_fake_evidence',
    suspectCount: 4,
    culpritCount: 1,
    fakeEvidenceCount: 1,
    timeAttack: false,
    scoreMultiplier: 1,
  },
  wed_accomplices: {
    id: 'wed_accomplices',
    suspectCount: 4,
    culpritCount: 2,
    fakeEvidenceCount: 0,
    timeAttack: false,
    scoreMultiplier: 1,
  },
  thu_normal: {
    id: 'thu_normal',
    suspectCount: 4,
    culpritCount: 1,
    fakeEvidenceCount: 0,
    timeAttack: false,
    scoreMultiplier: 1,
  },
  fri_normal: {
    id: 'fri_normal',
    suspectCount: 4,
    culpritCount: 1,
    fakeEvidenceCount: 0,
    timeAttack: false,
    scoreMultiplier: 1,
  },
  sat_time_attack: {
    id: 'sat_time_attack',
    suspectCount: 4,
    culpritCount: 1,
    fakeEvidenceCount: 0,
    timeAttack: true,
    timeLimitSec: 60,
    scoreMultiplier: 1.5,
  },
  // Sunday Cold Case (MVP light): 6 suspects + 1 planted fake evidence.
  sun_cold_case: {
    id: 'sun_cold_case',
    suspectCount: 6,
    culpritCount: 1,
    fakeEvidenceCount: 1,
    timeAttack: false,
    scoreMultiplier: 1,
  },
};

const WEEKDAY_TO_TWIST: readonly TwistId[] = [
  'sun_cold_case', // 0 = Sunday
  'mon_warmup', // 1 = Monday
  'tue_fake_evidence', // 2 = Tuesday
  'wed_accomplices', // 3 = Wednesday
  'thu_normal', // 4 = Thursday (v1.1 placeholder: normal 4-suspect logic)
  'fri_normal', // 5 = Friday (v1.1 placeholder: normal 4-suspect logic)
  'sat_time_attack', // 6 = Saturday
];

/** Map a YYYY-MM-DD UTC date to its daily twist configuration. */
export function getTwistForDate(date: string): TwistInfo {
  const { weekday } = parseUtcDate(date);
  const id = WEEKDAY_TO_TWIST[weekday]!;
  return getTwistById(id);
}

/** Build full TwistInfo with i18n keys for a TwistId. */
export function getTwistById(id: TwistId): TwistInfo {
  const spec = TWIST_SPECS[id];
  return {
    ...spec,
    nameKey: `case.twist.${id}.name`,
    descKey: `case.twist.${id}.desc`,
  };
}
