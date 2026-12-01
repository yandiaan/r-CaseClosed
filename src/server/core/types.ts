/**
 * Internal Case model (PRD 3.1) including server-only secret fields.
 * Pure data structures; text is always represented as i18n keys + params (TASKS.md 0.5).
 */

export const TIME_SLOTS = ['01:00', '02:00', '03:00', '04:00'] as const;
export type TimeSlot = (typeof TIME_SLOTS)[number];

export const TRAITS = ['cat', 'kopi', 'night', 'mod'] as const;
export type TraitId = (typeof TRAITS)[number];

export type EvidenceKind = TraitId | 'keycard';

export type TwistId =
  | 'mon_warmup'
  | 'tue_fake_evidence'
  | 'wed_accomplices'
  | 'thu_normal'
  | 'fri_normal'
  | 'sat_time_attack'
  | 'sun_cold_case';

export interface TwistInfo {
  id: TwistId;
  nameKey: string;
  descKey: string;
  suspectCount: number;
  culpritCount: number;
  fakeEvidenceCount: number;
  timeAttack: boolean;
  timeLimitSec?: number;
  scoreMultiplier: number;
}

export type ThemeId =
  | 'gold_heist'
  | 'spoiler_leak'
  | 'deleted_ama'
  | 'mass_downvote'
  | 'modqueue_swap'
  | 'flair_theft';

export interface ThemeRef {
  id: ThemeId;
  titleKey: string;
  briefKey: string;
  verbKey: string;
  placeKey: string;
  params: { sub: string };
}

export interface SuspectLook {
  skin: string;
  hair: string;
  style: number;
  shirt: string;
  acc: number;
}

export interface Suspect {
  id: string;
  name: string;
  look: SuspectLook;
}

export interface CaseMethod {
  room: string;
  slot: TimeSlot;
}

export interface SuspectTruth {
  room: string;
  slot: TimeSlot;
  /** Formatted as `${room}@${slot}` per PRD 3.1. */
  location: string;
  traits: Record<TraitId, boolean>;
}

export interface Evidence {
  id: string;
  kind: EvidenceKind;
  objectId: string;
  nameKey: string;
  foundKey: string;
  params: Record<string, string>;
  /** Populated for location/time evidence (kind === 'keycard'). */
  location?: CaseMethod;
  /** Secret: ID of the lying statement this evidence refutes. */
  refutes?: string;
  /** Secret: true when planted by culprit (Tuesday / Sunday). */
  fake?: boolean;
}

export interface DecoyObject {
  id: string;
  objectId: string;
  textKey: string;
  params: Record<string, string>;
}

export interface SceneObject {
  id: string;
  objectId: string;
  kind: 'evidence' | 'decoy';
  /** Secret when kind === 'evidence': references Evidence.id. */
  evidenceId?: string;
  textKey: string;
  params: Record<string, string>;
}

export type StatementClaim = 'trait' | 'location';

export type StatementValue =
  | { kind: 'trait'; trait: TraitId; value: boolean }
  | { kind: 'location'; room: string; slot: TimeSlot; asserted: boolean };

export interface Statement {
  id: string;
  by: string;
  subj: string;
  claim: StatementClaim;
  value: StatementValue;
  /** Secret: true if speaker is lying. */
  isLie: boolean;
  /** False for the 2 initial statements per suspect; true for Bantah! bonus statements. */
  isBonus: boolean;
  /** Secret: statement ID whose refutation unlocks this bonus statement. */
  unlockedByStmtId?: string;
  textKey: string;
  params: Record<string, string>;
}

export interface Case {
  date: string;
  caseNo: number;
  subredditId: string;
  subredditName: string;
  twist: TwistInfo;
  theme: ThemeRef;
  suspects: Suspect[];
  rooms: string[];
  slots: TimeSlot[];
  sceneObjects: SceneObject[];
  decoys: DecoyObject[];
  // Secret server-only fields:
  culprits: string[];
  truth: Record<string, SuspectTruth>;
  evidence: Evidence[];
  statements: Statement[];
  keyEvidenceIds: string[];
  method: CaseMethod;
}

export interface GenerateCaseInput {
  secret: string;
  subredditId: string;
  subredditName: string;
  /** YYYY-MM-DD UTC */
  date: string;
}
