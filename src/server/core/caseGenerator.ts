import { fieldCrimeRooms, fieldRoomSlots, fieldTraits, isFieldVenue, venueEvidenceKinds, venueForCase } from '../../shared/venues';
import { hashStr, mulberry32, pick, shuffle } from './rng';
import { countDistinctOutcomes, solveCase } from './solver';
import { computeCaseNo, getTwistForDate } from './twists';
import {
  TIME_SLOTS,
  TRAITS,
  type Case,
  type CaseMethod,
  type DecoyObject,
  type Evidence,
  type EvidenceKind,
  type GenerateCaseInput,
  type SceneObject,
  type Statement,
  type StatementValue,
  type Suspect,
  type SuspectLook,
  type SuspectTruth,
  type ThemeId,
  type ThemeRef,
  type TimeSlot,
  type TraitId,
  type TwistInfo,
} from './types';

const MAX_ATTEMPTS = 5000;
const MAX_FALLBACK_DEPTH = 16;
const TOTAL_SCENE_OBJECTS = 7;

const THEME_IDS: readonly ThemeId[] = [
  'gold_heist',
  'spoiler_leak',
  'deleted_ama',
  'mass_downvote',
  'modqueue_swap',
  'flair_theft',
];

const ROOM_POOL: readonly string[] = [
  'mod_office',
  'server_room',
  'break_lounge',
  'archive_desk',
  'studio_booth',
  'supply_closet',
];

const SUSPECT_NAMES: readonly string[] = [
  'kopi_susu',
  'nasgor99',
  'mie_ayam',
  'bakso_urat',
  'es_teh_manis',
  'martabak_manis',
  'sate_padang',
  'cilok_bandung',
  'teh_botol',
  'roti_bakar',
  'pixel_fox',
  'midnight_owl',
  'byte_bandit',
  'neon_kettle',
  'paper_crane',
  'amber_lantern',
  'velvet_cactus',
  'cobalt_mug',
];

const EVIDENCE_KINDS: readonly EvidenceKind[] = [
  'cat',
  'kopi',
  'night',
  'mod',
  'keycard',
];

/**
 * Neutral visual prop IDs mapped 1:1 from each EvidenceKind so hotspot
 * identities in `PublicCase.sceneObjects` never leak `EvidenceKind` names
 * or whether a hotspot actually holds evidence before inspection.
 */
const EVIDENCE_OBJECT_ID: Record<EvidenceKind, string> = {
  cat: 'chair',
  kopi: 'mug',
  night: 'monitor',
  mod: 'laptop',
  keycard: 'drawer',
};

const PURE_DECOY_OBJECTS: readonly string[] = ['plant', 'trash'];

/** Fixed 7-object scene pool present in every case (5 evidence-capable + 2 decoy-only). */
const SCENE_OBJECT_POOL: readonly string[] = [
  ...EVIDENCE_KINDS.map((kind) => EVIDENCE_OBJECT_ID[kind]),
  ...PURE_DECOY_OBJECTS,
];

const SKIN_COLORS = ['#f2c7a5', '#d9a27a', '#b07a52', '#8a5a3b'] as const;
const HAIR_COLORS = ['#1f1a16', '#5a3a22', '#a0522d', '#d9b26a', '#7a7a7a'] as const;
const SHIRT_COLORS = ['#2f5d8a', '#8a2f4f', '#2f7a5d', '#8a5a1f', '#4f3f8a', '#6b6b6b'] as const;

function buildThemeRef(id: ThemeId, subredditName: string): ThemeRef {
  return {
    id,
    titleKey: `case.theme.${id}.title`,
    briefKey: `case.theme.${id}.brief`,
    verbKey: `case.theme.${id}.verb`,
    placeKey: `case.theme.${id}.place`,
    params: { sub: subredditName },
  };
}

function makeLook(rng: () => number): SuspectLook {
  return {
    skin: pick(rng, SKIN_COLORS),
    hair: pick(rng, HAIR_COLORS),
    style: Math.floor(rng() * 4),
    shirt: pick(rng, SHIRT_COLORS),
    acc: Math.floor(rng() * 3),
  };
}

function makeTruth(
  rng: () => number,
  rooms: readonly string[],
): SuspectTruth {
  const room = pick(rng, rooms);
  const slot = pick(rng, TIME_SLOTS);
  const traits: Record<TraitId, boolean> = {
    cat: rng() < 0.5,
    kopi: rng() < 0.5,
    night: rng() < 0.5,
    mod: rng() < 0.5,
  };
  return {
    room,
    slot,
    location: `${room}@${slot}`,
    traits,
  };
}

function setSuspectLocation(
  truth: SuspectTruth,
  room: string,
  slot: TimeSlot,
): void {
  truth.room = room;
  truth.slot = slot;
  truth.location = `${room}@${slot}`;
}

function evidenceMatchesSuspect(ev: Evidence, truth: SuspectTruth): boolean {
  if (ev.kind === 'keycard') {
    return (
      ev.location !== undefined &&
      truth.room === ev.location.room &&
      truth.slot === ev.location.slot
    );
  }
  return truth.traits[ev.kind];
}

function buildStatement(
  id: string,
  by: string,
  subj: string,
  value: StatementValue,
  isLie: boolean,
  isBonus: boolean,
  nameById: ReadonlyMap<string, string>,
  unlockedByStmtId?: string,
): Statement {
  const relation = by === subj ? 'self' : 'other';
  const subjName = nameById.get(subj) ?? subj;

  if (value.kind === 'trait') {
    const textKey = `case.stmt.${value.trait}.${relation}.${value.value ? 'true' : 'false'}`;
    const params: Record<string, string> =
      relation === 'self' ? {} : { o: subjName };
    return {
      id,
      by,
      subj,
      claim: 'trait',
      value,
      isLie,
      isBonus,
      ...(unlockedByStmtId ? { unlockedByStmtId } : {}),
      textKey,
      params,
    };
  }

  const textKey = `case.stmt.location.${relation}.${value.asserted ? 'true' : 'false'}`;
  const params: Record<string, string> =
    relation === 'self'
      ? { room: value.room, slot: value.slot }
      : { o: subjName, room: value.room, slot: value.slot };
  return {
    id,
    by,
    subj,
    claim: 'location',
    value,
    isLie,
    isBonus,
    ...(unlockedByStmtId ? { unlockedByStmtId } : {}),
    textKey,
    params,
  };
}

function randomWrongLocation(
  rng: () => number,
  rooms: readonly string[],
  exclude: CaseMethod,
): CaseMethod {
  const candidates: CaseMethod[] = [];
  for (const room of rooms) {
    for (const slot of TIME_SLOTS) {
      if (room !== exclude.room || slot !== exclude.slot) {
        candidates.push({ room, slot });
      }
    }
  }
  return pick(rng, candidates);
}

function statementSignature(st: {
  by: string;
  subj: string;
  value: StatementValue;
}): string {
  if (st.value.kind === 'trait') {
    return `${st.by}|${st.subj}|t|${st.value.trait}|${st.value.value}`;
  }
  return `${st.by}|${st.subj}|l|${st.value.room}@${st.value.slot}|${st.value.asserted}`;
}

function generateAttempt(
  rng: () => number,
  input: GenerateCaseInput,
  caseNo: number,
  twist: TwistInfo,
): Case | null {
  const themeId = pick(rng, THEME_IDS);
  const venue = venueForCase(caseNo);
  const theme = buildThemeRef(themeId, input.subredditName);
  const fieldCase = isFieldVenue(venue);
  if (fieldCase) {
    theme.titleKey = `case.${venue}.theme.title`;
    theme.briefKey = `case.${venue}.theme.brief`;
    theme.verbKey = `case.${venue}.theme.verb`;
    theme.placeKey = `case.venue.${venue}`;
  }
  const roomPool = fieldCase ? fieldRoomSlots.map((slot) => `${venue}_${slot}`) : ROOM_POOL;
  const rooms = shuffle(rng, roomPool).slice(0, 4);
  const crimeRoom = fieldCase ? fieldCrimeRooms[venue] : undefined;
  if (crimeRoom && !rooms.includes(crimeRoom)) rooms[3] = crimeRoom;
  const pickedNames = shuffle(rng, SUSPECT_NAMES).slice(0, twist.suspectCount);

  const suspects: Suspect[] = pickedNames.map((name, idx) => ({
    id: `s${idx}`,
    name,
    look: makeLook(rng),
  }));
  const nameById = new Map<string, string>(suspects.map((s) => [s.id, s.name]));

  const suspectIndices = suspects.map((_, i) => i);
  const culpritIdxSet = new Set(
    shuffle(rng, suspectIndices).slice(0, twist.culpritCount),
  );
  const culprits = suspects
    .filter((_, i) => culpritIdxSet.has(i))
    .map((s) => s.id);
  const honestSuspects = suspects.filter((_, i) => !culpritIdxSet.has(i));

  const method: CaseMethod = {
    room: crimeRoom ?? pick(rng, rooms),
    slot: pick(rng, TIME_SLOTS),
  };

  const truth: Record<string, SuspectTruth> = {};
  for (const s of suspects) {
    truth[s.id] = makeTruth(rng, rooms);
  }
  for (const cId of culprits) {
    setSuspectLocation(truth[cId]!, method.room, method.slot);
  }

  // Pick 3 real evidence kinds (+ 1 fake when fakeEvidenceCount === 1, or 3-4 real when 0 fake).
  const realEvidenceCount =
    twist.fakeEvidenceCount > 0 ? 3 : rng() < 0.7 ? 3 : 4;
  const shuffledKinds = shuffle(rng, EVIDENCE_KINDS);
  const realKinds = shuffledKinds.slice(0, realEvidenceCount);
  const fakeKinds = shuffledKinds.slice(
    realEvidenceCount,
    realEvidenceCount + twist.fakeEvidenceCount,
  );

  // Enforce culprit truth against real and fake evidence.
  for (const kind of realKinds) {
    if (kind !== 'keycard') {
      for (const cId of culprits) {
        truth[cId]!.traits[kind] = true;
      }
    }
  }
  for (const kind of fakeKinds) {
    if (kind !== 'keycard') {
      for (const cId of culprits) {
        truth[cId]!.traits[kind] = false;
      }
    }
  }

  const evidence: Evidence[] = [];
  let evCounter = 0;
  for (const kind of realKinds) {
    const id = `ev_${evCounter++}`;
    const objectId = EVIDENCE_OBJECT_ID[kind];
    if (kind === 'keycard') {
      evidence.push({
        id,
        kind,
        objectId,
        nameKey: `case.ev.${kind}.name`,
        foundKey: `case.ev.${kind}.found`,
        params: { room: method.room, slot: method.slot },
        location: { ...method },
      });
    } else {
      evidence.push({
        id,
        kind,
        objectId,
        nameKey: `case.ev.${kind}.name`,
        foundKey: `case.ev.${kind}.found`,
        params: {},
      });
    }
  }

  const realEvidence = evidence.slice();

  for (const kind of fakeKinds) {
    const id = `ev_${evCounter++}`;
    const objectId = EVIDENCE_OBJECT_ID[kind];
    if (kind === 'keycard') {
      const fakeLoc = randomWrongLocation(rng, rooms, method);
      evidence.push({
        id,
        kind,
        objectId,
        nameKey: `case.ev.${kind}.name`,
        foundKey: `case.ev.${kind}.found`,
        params: { room: fakeLoc.room, slot: fakeLoc.slot },
        location: fakeLoc,
        fake: true,
      });
    } else {
      evidence.push({
        id,
        kind,
        objectId,
        nameKey: `case.ev.${kind}.name`,
        foundKey: `case.ev.${kind}.found`,
        params: {},
        fake: true,
      });
    }
  }

  // Acceptance pre-check: at least 1 innocent decoy suspect matches >= 2 real evidences.
  const decoyMatchCount = honestSuspects.filter((s) => {
    const t = truth[s.id]!;
    return realEvidence.filter((ev) => evidenceMatchesSuspect(ev, t)).length >= 2;
  }).length;
  if (decoyMatchCount < 1) {
    return null;
  }

  // Build statements: 2 initial per suspect + bonus statements for refuted lies.
  const initialStatements: Statement[] = [];
  const bonusStatements: Statement[] = [];
  const seenSigs = new Set<string>();
  const keyEvidenceIds: string[] = [];
  let stmtCounter = 0;

  const pushStatement = (
    by: string,
    subj: string,
    value: StatementValue,
    isLie: boolean,
    isBonus: boolean,
    unlockedByStmtId?: string,
  ): Statement | null => {
    const sig = statementSignature({ by, subj, value });
    if (!isBonus && seenSigs.has(sig)) return null;
    if (!isBonus) seenSigs.add(sig);
    const st = buildStatement(
      `st_${stmtCounter++}`,
      by,
      subj,
      value,
      isLie,
      isBonus,
      nameById,
      unlockedByStmtId,
    );
    if (isBonus) {
      bonusStatements.push(st);
    } else {
      initialStatements.push(st);
    }
    return st;
  };

  const makeLieValueForEvidence = (ev: Evidence): StatementValue => {
    if (ev.kind === 'keycard') {
      if (rng() < 0.5) {
        return {
          kind: 'location',
          room: method.room,
          slot: method.slot,
          asserted: false,
        };
      }
      const wrong = randomWrongLocation(rng, rooms, method);
      return {
        kind: 'location',
        room: wrong.room,
        slot: wrong.slot,
        asserted: true,
      };
    }
    return { kind: 'trait', trait: ev.kind, value: false };
  };

  const makeCulpritBonusClaim = (
    cId: string,
    primaryVal: StatementValue,
  ): { subj: string; value: StatementValue } => {
    if (primaryVal.kind === 'trait') {
      return {
        subj: cId,
        value: {
          kind: 'location',
          room: method.room,
          slot: method.slot,
          asserted: false,
        },
      };
    }
    const otherSuspect = pick(
      rng,
      suspects.filter((s) => s.id !== cId),
    );
    const t = pick(rng, TRAITS);
    return {
      subj: otherSuspect.id,
      value: {
        kind: 'trait',
        trait: t,
        value: !truth[otherSuspect.id]!.traits[t],
      },
    };
  };

  // Culprits: 2 initial lies each; at least stmt0 is directly refuted by a real evidence.
  const shuffledRealEvs = shuffle(rng, realEvidence);
  culprits.forEach((cId, idx) => {
    const ev0 = shuffledRealEvs[idx % shuffledRealEvs.length]!;
    const val0 = makeLieValueForEvidence(ev0);
    const st0 = pushStatement(cId, cId, val0, true, false);
    if (st0) {
      if (!ev0.refutes) {
        ev0.refutes = st0.id;
        keyEvidenceIds.push(ev0.id);
      }
      const bonus = makeCulpritBonusClaim(cId, val0);
      pushStatement(cId, bonus.subj, bonus.value, true, true, st0.id);
    }

    // Second initial statement for culprit cId:
    let createdSecond = false;
    const unusedEv = shuffledRealEvs.find((ev) => !ev.refutes);
    if (unusedEv && rng() < 0.4) {
      const val1 = makeLieValueForEvidence(unusedEv);
      const st1 = pushStatement(cId, cId, val1, true, false);
      if (st1) {
        unusedEv.refutes = st1.id;
        keyEvidenceIds.push(unusedEv.id);
        const bonus1 = makeCulpritBonusClaim(cId, val1);
        pushStatement(cId, bonus1.subj, bonus1.value, true, true, st1.id);
        createdSecond = true;
      }
    }

    for (let retry = 0; !createdSecond && retry < 12; retry++) {
      const other = pick(
        rng,
        suspects.filter((s) => s.id !== cId),
      );
      let val1: StatementValue;
      let subj = other.id;
      if (rng() < 0.35) {
        subj = cId;
        const wrong = randomWrongLocation(rng, rooms, method);
        val1 =
          rng() < 0.5
            ? {
                kind: 'location',
                room: method.room,
                slot: method.slot,
                asserted: false,
              }
            : {
                kind: 'location',
                room: wrong.room,
                slot: wrong.slot,
                asserted: true,
              };
      } else if (rng() < 0.75) {
        const t = pick(rng, TRAITS);
        val1 = { kind: 'trait', trait: t, value: !truth[other.id]!.traits[t] };
      } else {
        const otherTruth = truth[other.id]!;
        const wrong = randomWrongLocation(rng, rooms, {
          room: otherTruth.room,
          slot: otherTruth.slot,
        });
        val1 = {
          kind: 'location',
          room: wrong.room,
          slot: wrong.slot,
          asserted: true,
        };
      }
      if (pushStatement(cId, subj, val1, true, false)) {
        createdSecond = true;
      }
    }
  });

  // Honest suspects: 2 initial truthful statements each.
  const hasRealKeycard = realEvidence.some((ev) => ev.kind === 'keycard');
  const fakeEvs = evidence.filter((ev) => ev.fake);

  // Build planned truthful statements for honest suspects so method & fake evidence are grounded.
  const honestQueues = new Map<string, Array<{ subj: string; value: StatementValue }>>();
  for (const h of honestSuspects) {
    honestQueues.set(h.id, []);
  }

  if (honestSuspects.length > 0) {
    // Ground method when no real keycard exists (or occasionally even when it does).
    if (!hasRealKeycard || rng() < 0.4) {
      const witness = pick(rng, honestSuspects);
      const targetCulprit = pick(rng, culprits);
      honestQueues.get(witness.id)!.push({
        subj: targetCulprit,
        value: {
          kind: 'location',
          room: method.room,
          slot: method.slot,
          asserted: true,
        },
      });
    }

    // Ground fake evidence so the planted clue is logically deducible.
    for (const fakeEv of fakeEvs) {
      const witness = pick(rng, honestSuspects);
      const targetCulprit = pick(rng, culprits);
      if (fakeEv.kind === 'keycard' && fakeEv.location) {
        honestQueues.get(witness.id)!.push({
          subj: targetCulprit,
          value: {
            kind: 'location',
            room: fakeEv.location.room,
            slot: fakeEv.location.slot,
            asserted: false,
          },
        });
      } else if (fakeEv.kind !== 'keycard') {
        honestQueues.get(witness.id)!.push({
          subj: targetCulprit,
          value: { kind: 'trait', trait: fakeEv.kind, value: false },
        });
      }
    }
  }

  for (const h of honestSuspects) {
    const queue = honestQueues.get(h.id)!;
    let count = 0;

    for (const planned of queue) {
      if (count >= 2) break;
      if (pushStatement(h.id, planned.subj, planned.value, false, false)) {
        count++;
      }
    }

    for (let retry = 0; count < 2 && retry < 20; retry++) {
      const self = count === 0 ? rng() < 0.45 : rng() < 0.35;
      const subj = self
        ? h.id
        : pick(
            rng,
            suspects.filter((s) => s.id !== h.id),
          ).id;
      const subjTruth = truth[subj]!;

      let val: StatementValue;
      const roll = rng();
      if (roll < 0.7) {
        const t = pick(rng, TRAITS);
        val = { kind: 'trait', trait: t, value: subjTruth.traits[t] };
      } else if (roll < 0.9) {
        val = {
          kind: 'location',
          room: subjTruth.room,
          slot: subjTruth.slot,
          asserted: true,
        };
      } else {
        const wrong = randomWrongLocation(rng, rooms, {
          room: subjTruth.room,
          slot: subjTruth.slot,
        });
        val = {
          kind: 'location',
          room: wrong.room,
          slot: wrong.slot,
          asserted: false,
        };
      }

      if (pushStatement(h.id, subj, val, false, false)) {
        count++;
      }
    }

    if (count !== 2) return null;
  }

  // Verify every suspect has exactly 2 initial statements and keyEvidenceIds is valid.
  for (const s of suspects) {
    const initCount = initialStatements.filter((st) => st.by === s.id).length;
    if (initCount !== 2) return null;
  }
  if (keyEvidenceIds.length === 0) return null;

  // Note: bonus statements refer to statement IDs in initialStatements.
  // Make sure every bonus statement's target textKey/params doesn't collide and links validly.
  const allStatements = [...initialStatements, ...bonusStatements];
  if (fieldCase) {
    for (const statement of allStatements) {
      const value = statement.value;
      if (value.kind === 'trait' && fieldTraits.some((trait) => trait === value.trait)) {
        statement.textKey = statement.textKey.replace('case.stmt.', 'case.field.stmt.');
      }
    }
  }

  // Build 7 scene objects from the fixed pool: 3-4 hold evidence, the rest are empty decoys.
  const evidencePrefix = `case.${venue}.ev`;
  const objectPrefix = venue === 'radio' ? 'case' : `case.${venue}`;
  for (const item of evidence) {
    if (!venueEvidenceKinds[venue].some((kind) => kind === item.kind)) continue;
    item.nameKey = `${evidencePrefix}.${item.kind}.name`;
    item.foundKey = `${evidencePrefix}.${item.kind}.found`;
  }
  const evidenceByObjectId = new Map<string, Evidence>(
    evidence.map((ev) => [ev.objectId, ev]),
  );

  const decoys: DecoyObject[] = [];
  const rawSceneObjects: SceneObject[] = [];
  let decCounter = 0;

  for (const objectId of SCENE_OBJECT_POOL.slice(0, TOTAL_SCENE_OBJECTS)) {
    const id = `obj_${objectId}`;
    const ev = evidenceByObjectId.get(objectId);
    if (ev) {
      rawSceneObjects.push({
        id,
        objectId,
        kind: 'evidence',
        evidenceId: ev.id,
        textKey: ev.foundKey,
        params: ev.params,
      });
    } else {
      const textKey = `${objectPrefix}.decoy.${objectId}`;
      decoys.push({
        id: `dec_${decCounter++}`,
        objectId,
        textKey,
        params: {},
      });
      rawSceneObjects.push({
        id,
        objectId,
        kind: 'decoy',
        textKey,
        params: {},
      });
    }
  }

  const sceneObjects: SceneObject[] = shuffle(rng, rawSceneObjects);

  const candidate: Case = {
    date: input.date,
    caseNo,
    subredditId: input.subredditId,
    subredditName: input.subredditName,
    twist,
    theme,
    suspects,
    rooms,
    slots: [...TIME_SLOTS],
    sceneObjects,
    decoys,
    culprits,
    truth,
    evidence,
    statements: allStatements,
    keyEvidenceIds,
    method,
  };

  // Acceptance filter: unique solution with initial statements alone AND with bonus statements.
  const initSolutions = solveCase(candidate, false);
  if (
    initSolutions.length !== 1 ||
    countDistinctOutcomes(initSolutions) !== 1
  ) {
    return null;
  }

  const sol = initSolutions[0]!;
  if (
    sol.culprits.join(',') !== culprits.join(',') ||
    sol.method.room !== method.room ||
    sol.method.slot !== method.slot
  ) {
    return null;
  }

  const fullSolutions = solveCase(candidate, true);
  if (
    fullSolutions.length !== 1 ||
    countDistinctOutcomes(fullSolutions) !== 1
  ) {
    return null;
  }

  return candidate;
}

function generateWithSeed(
  input: GenerateCaseInput,
  seedStr: string,
  caseNo: number,
  twist: TwistInfo,
  depth: number,
): Case {
  if (depth > MAX_FALLBACK_DEPTH) {
    throw new Error(
      `Failed to generate valid case after ${MAX_FALLBACK_DEPTH} fallback seeds for ${input.date}`,
    );
  }
  const rng = mulberry32(hashStr(seedStr));
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const generated = generateAttempt(rng, input, caseNo, twist);
    if (generated) {
      return generated;
    }
  }
  return generateWithSeed(input, `${seedStr}x`, caseNo, twist, depth + 1);
}

/**
 * Deterministically generate a complete, solver-verified daily Case.
 * Pure function: no I/O, no Date.now(), no Redis, no Devvit imports.
 */
export function generateCase(input: GenerateCaseInput): Case {
  const caseNo = computeCaseNo(input.date);
  const twist = getTwistForDate(input.date);
  const baseSeedStr = `${input.secret}${input.subredditId}${input.date}`;
  return generateWithSeed(input, baseSeedStr, caseNo, twist, 0);
}
