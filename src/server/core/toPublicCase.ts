import type {
  PublicCase,
  PublicEvidence,
  PublicRoom,
  PublicSceneObject,
  PublicStatement,
  PublicSuspect,
  PublicTheme,
  PublicTwist,
} from '../../shared/types/api';
import type { Case, Evidence, SceneObject, Statement } from './types';
import { venueForCase, type CaseVenue } from '../../shared/venues';

/**
 * Per-player progress used to project only the clues and statements
 * the player is permitted to see at this point in the session.
 */
export interface CaseProgress {
  /** Scene object IDs (`SceneObject.id`) already inspected by the player. */
  inspectedObjectIds?: Iterable<string>;
  /** Suspect IDs (`Suspect.id`) already interrogated via `/api/ask`. */
  askedSuspectIds?: Iterable<string>;
  /** Statement IDs (`Statement.id`) already successfully refuted by the player. */
  refutedStatementIds?: Iterable<string>;
}

function toReadonlySet(items?: Iterable<string>): ReadonlySet<string> {
  if (!items) return new Set<string>();
  return items instanceof Set ? items : new Set<string>(items);
}

function toPublicTwist(c: Case): PublicTwist {
  return {
    id: c.twist.id,
    name: { key: c.twist.nameKey, params: {} },
    description: { key: c.twist.descKey, params: {} },
    suspectCount: c.twist.suspectCount,
    culpritCount: c.twist.culpritCount,
    timeAttack: c.twist.timeAttack,
    timeLimitSec: c.twist.timeLimitSec ?? null,
    scoreMultiplier: c.twist.scoreMultiplier,
  };
}

function toPublicTheme(c: Case): PublicTheme {
  const params = { ...c.theme.params };
  return {
    id: c.theme.id,
    title: { key: c.theme.titleKey, params: { ...params } },
    brief: { key: c.theme.briefKey, params: { ...params } },
    verb: { key: c.theme.verbKey, params: { ...params } },
    placeLabel: { key: c.theme.placeKey, params: { ...params } },
  };
}

function toPublicSuspects(c: Case): PublicSuspect[] {
  return c.suspects.map(
    (s): PublicSuspect => ({
      id: s.id,
      name: s.name,
      look: {
        skin: s.look.skin,
        hair: s.look.hair,
        style: s.look.style,
        shirt: s.look.shirt,
        acc: s.look.acc,
      },
    }),
  );
}

function toPublicRooms(c: Case): PublicRoom[] {
  return c.rooms.map(
    (roomId): PublicRoom => ({
      id: roomId,
      name: { key: `case.room.${roomId}`, params: {} },
    }),
  );
}

function toPublicSceneObject(
  obj: SceneObject,
  inspectedSet: ReadonlySet<string>,
  venue: CaseVenue,
): PublicSceneObject {
  const inspected = inspectedSet.has(obj.id);
  const foundEvidenceId =
    inspected && obj.kind === 'evidence' && obj.evidenceId
      ? obj.evidenceId
      : null;

  return {
    id: obj.id,
    objectId: obj.objectId,
    label: { key: venue === 'archive' ? `case.archive.object.${obj.objectId}` : `case.object.${obj.objectId}`, params: {} },
    inspected,
    foundEvidenceId,
  };
}

/**
 * Project a single internal Evidence item into its client-safe PublicEvidence form.
 * Never includes `refutes` or `fake`.
 */
export function toPublicEvidence(
  ev: Evidence,
  sceneObjectId?: string,
): PublicEvidence {
  return {
    id: ev.id,
    kind: ev.kind,
    objectId: sceneObjectId ?? `obj_${ev.objectId}`,
    name: { key: ev.nameKey, params: {} },
    foundText: { key: ev.foundKey, params: { ...ev.params } },
    location: ev.location
      ? { room: ev.location.room, slot: ev.location.slot }
      : null,
  };
}

/**
 * Project a single internal Statement into its client-safe PublicStatement form.
 * Never includes `isLie`, `unlockedByStmtId`, or internal `value`.
 */
export function toPublicStatement(
  stmt: Statement,
  refutedStatementIds: ReadonlySet<string> = new Set<string>(),
): PublicStatement {
  return {
    id: stmt.id,
    suspectId: stmt.by,
    subjectId: stmt.subj,
    claim: stmt.claim,
    text: { key: stmt.textKey, params: { ...stmt.params } },
    isBonus: stmt.isBonus,
    refuted: refutedStatementIds.has(stmt.id),
  };
}

/**
 * Return only the PublicEvidence items the player has actually discovered
 * by inspecting their corresponding scene objects.
 */
export function getPublicEvidenceForProgress(
  c: Case,
  progress: CaseProgress = {},
): PublicEvidence[] {
  const inspectedSet = toReadonlySet(progress.inspectedObjectIds);
  if (inspectedSet.size === 0) return [];

  const evidenceById = new Map<string, Evidence>(
    c.evidence.map((ev) => [ev.id, ev]),
  );

  const discovered: PublicEvidence[] = [];
  for (const obj of c.sceneObjects) {
    if (
      inspectedSet.has(obj.id) &&
      obj.kind === 'evidence' &&
      obj.evidenceId !== undefined
    ) {
      const ev = evidenceById.get(obj.evidenceId);
      if (ev) {
        discovered.push(toPublicEvidence(ev, obj.id));
      }
    }
  }
  return discovered;
}

/**
 * Return a suspect's visible statements: their 2 initial statements plus any
 * bonus statement unlocked by a statement ID already in `refutedStatementIds`.
 */
export function getPublicStatementsForSuspect(
  c: Case,
  suspectId: string,
  refutedStatementIds?: Iterable<string>,
): PublicStatement[] {
  const refutedSet = toReadonlySet(refutedStatementIds);
  const result: PublicStatement[] = [];

  for (const stmt of c.statements) {
    if (stmt.by !== suspectId) continue;
    if (stmt.isBonus) {
      if (!stmt.unlockedByStmtId || !refutedSet.has(stmt.unlockedByStmtId)) {
        continue;
      }
    }
    result.push(toPublicStatement(stmt, refutedSet));
  }

  return result;
}

/**
 * Return all statements the player has heard so far:
 * only for suspects in `askedSuspectIds`, and bonus statements only once
 * their unlocking statement has been refuted.
 */
export function getPublicStatementsForProgress(
  c: Case,
  progress: CaseProgress = {},
): PublicStatement[] {
  const askedSet = toReadonlySet(progress.askedSuspectIds);
  if (askedSet.size === 0) return [];

  const refutedSet = toReadonlySet(progress.refutedStatementIds);
  const result: PublicStatement[] = [];

  for (const stmt of c.statements) {
    if (!askedSet.has(stmt.by)) continue;
    if (stmt.isBonus) {
      if (!stmt.unlockedByStmtId || !refutedSet.has(stmt.unlockedByStmtId)) {
        continue;
      }
    }
    result.push(toPublicStatement(stmt, refutedSet));
  }

  return result;
}

/**
 * Serialize an internal Case + player progress into the client-safe PublicCase
 * defined by `src/shared/types/api.ts`.
 *
 * Strips all secret server fields (`truth`, `isLie`, `culprits`, `fake`,
 * `refutes`, `keyEvidenceIds`, `method`, `unlockedByStmtId`, uninspected
 * scene-object `kind`/`evidenceId`, and `twist.fakeEvidenceCount`).
 */
export function toPublicCase(
  c: Case,
  progress: CaseProgress = {},
): PublicCase {
  const inspectedSet = toReadonlySet(progress.inspectedObjectIds);
  const venue = venueForCase(c.caseNo);

  return {
    date: c.date,
    caseNo: c.caseNo,
    venue,
    subredditName: c.subredditName,
    twist: toPublicTwist(c),
    theme: toPublicTheme(c),
    suspects: toPublicSuspects(c),
    rooms: toPublicRooms(c),
    slots: [...c.slots],
    sceneObjects: c.sceneObjects.map((obj) =>
      toPublicSceneObject(obj, inspectedSet, venue),
    ),
  };
}
