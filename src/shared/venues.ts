export type CaseVenue = 'radio' | 'archive';

export function venueForCase(caseNo: number): CaseVenue {
  return caseNo > 0 && caseNo % 2 === 0 ? 'archive' : 'radio';
}

export const archiveObjectIds = ['chair', 'mug', 'monitor', 'laptop', 'drawer', 'plant', 'trash'] as const;
export const archiveEvidenceKinds = ['cat', 'night', 'mod'] as const;
