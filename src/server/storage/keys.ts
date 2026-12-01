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

export const keys = {
  case: caseKey,
  post: postKey,
  dailyPost: dailyPostKey,
  session: sessionKey,
  leaderboardDay: leaderboardDayKey,
  leaderboardWeek: leaderboardWeekKey,
  user: userKey,
  stats: statsKey,
  phantom: phantomKey,
} as const;
