export const detectiveIds = ['arga', 'nara', 'elias', 'amara'] as const;
export type DetectiveId = typeof detectiveIds[number];
export const defaultDetective: DetectiveId = 'arga';

export function isDetectiveId(value: unknown): value is DetectiveId {
  return typeof value === 'string' && detectiveIds.some(id => id === value);
}

export function detectiveOrDefault(value: unknown): DetectiveId {
  return isDetectiveId(value) ? value : defaultDetective;
}
