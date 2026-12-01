import type {
  Case,
  CaseMethod,
  Evidence,
  Statement,
  TimeSlot,
  TraitId,
} from './types';

export interface SolveInput {
  suspectIds: readonly string[];
  rooms: readonly string[];
  slots: readonly TimeSlot[];
  traits: readonly TraitId[];
  statements: readonly Statement[];
  evidence: readonly Evidence[];
  culpritCount: number;
  fakeEvidenceCount: number;
}

export interface Hypothesis {
  culprits: string[];
  method: CaseMethod;
  fakeEvidenceIds: string[];
}

/** Generate all k-element index combinations from [0..n-1] in lexicographic order. */
function indexCombinations(n: number, k: number): number[][] {
  if (k === 0) return [[]];
  if (k > n || k < 0) return [];
  const out: number[][] = [];
  const cur: number[] = [];
  function backtrack(start: number): void {
    if (cur.length === k) {
      out.push(cur.slice());
      return;
    }
    const remaining = k - cur.length;
    for (let i = start; i <= n - remaining; i++) {
      cur.push(i);
      backtrack(i + 1);
      cur.pop();
    }
  }
  backtrack(0);
  return out;
}

function checkHypothesis(
  culpritIndices: readonly number[],
  fakeEvIndices: readonly number[],
  input: SolveInput,
  suspectIndexById: Map<string, number>,
  locIndexByKey: Map<string, number>,
  traitIndexById: Map<TraitId, number>,
  allLocMask: number,
  allLocations: readonly CaseMethod[],
): Hypothesis[] {
  const n = input.suspectIds.length;
  const numTraits = input.traits.length;

  // -1 = unknown, 0 = false, 1 = true
  const knownTraits = new Int8Array(n * numTraits).fill(-1);
  const possibleLocs = new Int32Array(n).fill(allLocMask);

  const setTrait = (sIdx: number, tIdx: number, val: boolean): boolean => {
    const cell = sIdx * numTraits + tIdx;
    const expected = val ? 1 : 0;
    const prev = knownTraits[cell]!;
    if (prev !== -1 && prev !== expected) {
      return false;
    }
    knownTraits[cell] = expected;
    return true;
  };

  const setLocation = (
    sIdx: number,
    locIdx: number,
    asserted: boolean,
  ): boolean => {
    const bit = 1 << locIdx;
    const nextMask = asserted
      ? possibleLocs[sIdx]! & bit
      : possibleLocs[sIdx]! & ~bit;
    if (nextMask === 0) {
      return false;
    }
    possibleLocs[sIdx] = nextMask;
    return true;
  };

  const isCulprit = new Uint8Array(n);
  for (const cIdx of culpritIndices) {
    isCulprit[cIdx] = 1;
  }

  const isFake = new Uint8Array(input.evidence.length);
  for (const fIdx of fakeEvIndices) {
    isFake[fIdx] = 1;
  }

  // Apply non-fake evidence constraints to every culprit.
  for (let ei = 0; ei < input.evidence.length; ei++) {
    if (isFake[ei]) continue;
    const ev = input.evidence[ei]!;
    if (ev.kind === 'keycard') {
      if (!ev.location) return [];
      const locIdx = locIndexByKey.get(`${ev.location.room}@${ev.location.slot}`);
      if (locIdx === undefined) return [];
      for (const cIdx of culpritIndices) {
        if (!setLocation(cIdx, locIdx, true)) return [];
      }
    } else {
      const tIdx = traitIndexById.get(ev.kind);
      if (tIdx === undefined) return [];
      for (const cIdx of culpritIndices) {
        if (!setTrait(cIdx, tIdx, true)) return [];
      }
    }
  }

  // Apply statement constraints: honest suspects tell the truth, culprits lie.
  for (const st of input.statements) {
    const byIdx = suspectIndexById.get(st.by);
    const subjIdx = suspectIndexById.get(st.subj);
    if (byIdx === undefined || subjIdx === undefined) return [];
    const speakerLies = isCulprit[byIdx] === 1;

    if (st.value.kind === 'trait') {
      const tIdx = traitIndexById.get(st.value.trait);
      if (tIdx === undefined) return [];
      const expected = speakerLies ? !st.value.value : st.value.value;
      if (!setTrait(subjIdx, tIdx, expected)) return [];
    } else {
      const locIdx = locIndexByKey.get(`${st.value.room}@${st.value.slot}`);
      if (locIdx === undefined) return [];
      const expected = speakerLies ? !st.value.asserted : st.value.asserted;
      if (!setLocation(subjIdx, locIdx, expected)) return [];
    }
  }

  // All culprits were present at the same crime method (room, slot).
  let commonLocMask = allLocMask;
  for (const cIdx of culpritIndices) {
    commonLocMask &= possibleLocs[cIdx]!;
  }
  if (commonLocMask === 0) return [];

  const culprits = culpritIndices.map((i) => input.suspectIds[i]!);
  const fakeEvidenceIds = fakeEvIndices.map((i) => input.evidence[i]!.id);

  const results: Hypothesis[] = [];
  for (let locIdx = 0; locIdx < allLocations.length; locIdx++) {
    if ((commonLocMask & (1 << locIdx)) !== 0) {
      results.push({
        culprits,
        method: allLocations[locIdx]!,
        fakeEvidenceIds,
      });
    }
  }
  return results;
}

/**
 * Brute-force constraint solver returning every hypothesis (culprits, method, fakeEvidenceIds)
 * consistent with the given evidence and statements.
 */
export function solve(input: SolveInput): Hypothesis[] {
  const numLocations = input.rooms.length * input.slots.length;
  if (numLocations === 0 || numLocations > 30) {
    throw new Error(`Unsupported room*slot count: ${numLocations}`);
  }
  const allLocMask = (1 << numLocations) - 1;

  const suspectIndexById = new Map<string, number>();
  input.suspectIds.forEach((id, i) => suspectIndexById.set(id, i));

  const traitIndexById = new Map<TraitId, number>();
  input.traits.forEach((t, i) => traitIndexById.set(t, i));

  const locIndexByKey = new Map<string, number>();
  const allLocations: CaseMethod[] = [];
  for (const room of input.rooms) {
    for (const slot of input.slots) {
      locIndexByKey.set(`${room}@${slot}`, allLocations.length);
      allLocations.push({ room, slot });
    }
  }

  const culpritCombos = indexCombinations(
    input.suspectIds.length,
    input.culpritCount,
  );
  const fakeCombos = indexCombinations(
    input.evidence.length,
    input.fakeEvidenceCount,
  );

  const hypotheses: Hypothesis[] = [];
  for (const culpritIndices of culpritCombos) {
    for (const fakeEvIndices of fakeCombos) {
      const matches = checkHypothesis(
        culpritIndices,
        fakeEvIndices,
        input,
        suspectIndexById,
        locIndexByKey,
        traitIndexById,
        allLocMask,
        allLocations,
      );
      for (const h of matches) {
        hypotheses.push(h);
      }
    }
  }
  return hypotheses;
}

/** Convenience wrapper to solve a generated Case using initial (or all) statements. */
export function solveCase(
  c: Case,
  includeBonusStatements = false,
): Hypothesis[] {
  const statements = includeBonusStatements
    ? c.statements
    : c.statements.filter((s) => !s.isBonus);
  return solve({
    suspectIds: c.suspects.map((s) => s.id),
    rooms: c.rooms,
    slots: c.slots,
    traits: ['cat', 'kopi', 'night', 'mod'],
    statements,
    evidence: c.evidence,
    culpritCount: c.twist.culpritCount,
    fakeEvidenceCount: c.twist.fakeEvidenceCount,
  });
}

/** Count distinct (culprits, method) pairs across hypotheses. */
export function countDistinctOutcomes(hypotheses: readonly Hypothesis[]): number {
  const seen = new Set<string>();
  for (const h of hypotheses) {
    seen.add(`${h.culprits.join(',')}@${h.method.room}:${h.method.slot}`);
  }
  return seen.size;
}
