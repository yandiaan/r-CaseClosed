export const caseVenues = ['radio', 'archive', 'rail', 'cinema'] as const;
export type CaseVenue = typeof caseVenues[number];
export const fieldVenues = ['rail', 'cinema'] as const;
export const fieldTraits = ['night', 'mod'] as const;

export function venueForCase(caseNo: number): CaseVenue {
  return caseVenues[(Math.max(1, caseNo) - 1) % caseVenues.length]!;
}

export const venueObjectIds = ['chair', 'mug', 'monitor', 'laptop', 'drawer', 'plant', 'trash'] as const;
export const venueEvidenceKinds = {
  radio: [],
  archive: ['cat', 'night', 'mod'],
  rail: ['cat', 'night', 'mod', 'keycard'],
  cinema: ['cat', 'night', 'mod', 'keycard'],
} as const;

export function isFieldVenue(venue: CaseVenue): venue is typeof fieldVenues[number] {
  return venue === 'rail' || venue === 'cinema';
}

export const fieldRoomSlots = [0, 1, 2, 3, 4, 5] as const;
export const fieldCrimeRooms = { rail: 'rail_3', cinema: 'cinema_4' } as const;
