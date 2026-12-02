/**
 * Redis key builders matching PRD §4.3 exactly.
 */

export function caseKey(date: string): string {
  return `case:${date}`;
}

export function postKey(postId: string): string {
  return `post:${postId}`;
}

export function dailyPostKey(date: string): string {
  return `daily-post:${date}`;
}

export function sessionKey(date: string, userId: string): string {
  return `sess:${date}:${userId}`;
}

export function leaderboardDayKey(date: string): string {
  return `lb:${date}`;
}

export function leaderboardWeekKey(isoWeek: string): string {
  return `lb:week:${isoWeek}`;
}

export function userKey(userId: string): string {
  return `user:${userId}`;
}

export function statsKey(date: string): string {
  return `stats:${date}`;
}

export function phantomKey(isoWeek: string): string {
  return `phantom:${isoWeek}`;
}

export function profileDoneMarkerKey(userId: string, date: string): string {
  return `user:${userId}:done:${date}`;
}

export function leaderboardSubmittedKey(date: string, userId: string): string {
  return `lb:submitted:${date}:${userId}`;
}

export function leaderboardDayMetaKey(date: string): string {
  return `lb:meta:${date}`;
}

export function leaderboardWeekMetaKey(isoWeek: string): string {
  return `lb:meta:week:${isoWeek}`;
}

export function leaderboardSeqKey(): string {
  return 'lb:seq';
}

export function statsPlayedMarkerKey(date: string, userId: string): string {
  return `stats:played:${date}:${userId}`;
}

export function finishCaseMarkerKey(date: string, userId: string): string {
  return `finish:${date}:${userId}`;
}

export function rateLimitKey(userId: string, windowSec: number): string {
  return `rl:${userId}:${windowSec}`;
}

export function sessionLockKey(date: string, userId: string): string {
  return `lock:sess:${date}:${userId}`;
}

export function suspiciousKey(date: string): string {
  return `susp:${date}`;
}

export const keys = {
  case: caseKey,
  post: postKey,
  dailyPost: dailyPostKey,
  session: sessionKey,
  sessionLock: sessionLockKey,
  leaderboardDay: leaderboardDayKey,
  leaderboardWeek: leaderboardWeekKey,
  user: userKey,
  stats: statsKey,
  phantom: phantomKey,
  profileDoneMarker: profileDoneMarkerKey,
  leaderboardSubmitted: leaderboardSubmittedKey,
  leaderboardDayMeta: leaderboardDayMetaKey,
  leaderboardWeekMeta: leaderboardWeekMetaKey,
  leaderboardSeq: leaderboardSeqKey,
  statsPlayedMarker: statsPlayedMarkerKey,
  finishCaseMarker: finishCaseMarkerKey,
  rateLimit: rateLimitKey,
  suspicious: suspiciousKey,
} as const;
