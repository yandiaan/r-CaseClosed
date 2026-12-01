import type {
  AccusationAttempt,
  AccuseResponse,
  ApiErrorCode,
  AskResponse,
  CaseMethod,
  CaseOutcome,
  CaseResult,
  CommunityStats,
  InspectResponse,
  PublicEvidence,
  PublicStatement,
  RefuteResponse,
  SessionState,
} from '../../shared/types/api';
import { buildCaseReveal } from './reveal';
import { evaluateSessionScore } from './score';
import {
  getPublicEvidenceForProgress,
  getPublicStatementsForProgress,
  getPublicStatementsForSuspect,
  toPublicEvidence,
  toPublicStatement,
  type CaseProgress,
} from './toPublicCase';
import type { Case, Evidence, SceneObject, Statement } from './types';

export const MAX_CREDIBILITY = 3;
export const MAX_TRIES = 3;
export const FAST_ACCUSE_THRESHOLD_SEC = 15;

export type SessionAction =
  | {
      t: number;
      type: 'inspect';
      objectId: string;
      evidenceId: string | null;
      ok: boolean;
    }
  | {
      t: number;
      type: 'ask';
      suspectId: string;
      ok: boolean;
    }
  | {
      t: number;
      type: 'refute';
      statementId: string;
      evidenceId: string;
      ok: boolean;
    }
  | {
      t: number;
      type: 'accuse';
      culpritIds: string[];
      method: CaseMethod | null;
      keyEvidenceId: string | null;
      ok: boolean;
    };

/**
 * Plain JSON-serializable session record stored server-side for resume and scoring.
 */
export interface SessionRecord {
  schemaVersion: 1;
  caseKey: string;
  date: string;
  startedAt: number;
  inspectedObjectIds: string[];
  askedSuspectIds: string[];
  refutedStatementIds: string[];
  credibility: number;
  triesLeft: number;
  wrongAccusations: AccusationAttempt[];
  log: SessionAction[];
  done: boolean;
  finishedAt: number | null;
  result: CaseResult | null;
  shared: boolean;
}

export interface AccuseInput {
  culpritIds: readonly string[];
  method: CaseMethod | null;
  keyEvidenceId: string | null;
}

export type EngineResult<T> =
  | { ok: true; session: SessionRecord; response: T }
  | { ok: false; code: ApiErrorCode; message: string };

function err<T>(code: ApiErrorCode, message: string): EngineResult<T> {
  return { ok: false, code, message };
}

function cloneMethod(method: CaseMethod | null): CaseMethod | null {
  return method ? { room: method.room, slot: method.slot } : null;
}

function cloneAttempt(attempt: AccusationAttempt): AccusationAttempt {
  return {
    culpritIds: [...attempt.culpritIds],
    method: cloneMethod(attempt.method),
    keyEvidenceId: attempt.keyEvidenceId,
  };
}

function cloneAction(action: SessionAction): SessionAction {
  if (action.type === 'accuse') {
    return {
      ...action,
      culpritIds: [...action.culpritIds],
      method: cloneMethod(action.method),
    };
  }
  return { ...action };
}

function cloneSessionBase(s: SessionRecord): SessionRecord {
  return {
    schemaVersion: 1,
    caseKey: s.caseKey,
    date: s.date,
    startedAt: s.startedAt,
    inspectedObjectIds: [...s.inspectedObjectIds],
    askedSuspectIds: [...s.askedSuspectIds],
    refutedStatementIds: [...s.refutedStatementIds],
    credibility: s.credibility,
    triesLeft: s.triesLeft,
    wrongAccusations: s.wrongAccusations.map(cloneAttempt),
    log: s.log.map(cloneAction),
    done: s.done,
    finishedAt: s.finishedAt,
    result: s.result ? structuredClone(s.result) : null,
    shared: s.shared,
  };
}

function emptyCommunityStats(c: Case): CommunityStats {
  return {
    played: 0,
    finished: 0,
    solvedRate: 0,
    perfectCount: 0,
    accuseDistribution: c.suspects.map((sus) => ({
      suspectId: sus.id,
      count: 0,
      percentage: 0,
    })),
  };
}

function buildEngineCaseResult(
  c: Case,
  s: SessionRecord,
  outcome: CaseOutcome,
  finishedAt: number,
): CaseResult {
  const evaluated = evaluateSessionScore(c, s);
  const elapsedSec = Math.max(
    0,
    Math.floor((finishedAt - s.startedAt) / 1000),
  );
  return {
    outcome,
    score: evaluated.score,
    scoreBreakdown: evaluated.scoreBreakdown,
    elapsedSec,
    flaggedFast: elapsedSec < FAST_ACCUSE_THRESHOLD_SEC,
    rankInSub: null,
    reveal: buildCaseReveal(c),
    communityStats: emptyCommunityStats(c),
    streak: 0,
    rank: 'rookie',
    phantomClue: null,
  };
}

function hasFoundEvidence(
  c: Case,
  inspectedObjectIds: readonly string[],
  evidenceId: string,
): boolean {
  const inspectedSet = new Set(inspectedObjectIds);
  return c.sceneObjects.some(
    (obj) =>
      inspectedSet.has(obj.id) &&
      obj.kind === 'evidence' &&
      obj.evidenceId === evidenceId,
  );
}

function hasHeardStatement(
  s: SessionRecord,
  stmt: Statement,
): boolean {
  if (!s.askedSuspectIds.includes(stmt.by)) {
    return false;
  }
  if (!stmt.isBonus) {
    return true;
  }
  return (
    stmt.unlockedByStmtId !== undefined &&
    s.refutedStatementIds.includes(stmt.unlockedByStmtId)
  );
}

function isSameAccusation(
  a: AccusationAttempt,
  b: AccuseInput,
): boolean {
  if (a.keyEvidenceId !== b.keyEvidenceId) {
    return false;
  }
  if ((a.method === null) !== (b.method === null)) {
    return false;
  }
  if (
    a.method !== null &&
    b.method !== null &&
    (a.method.room !== b.method.room || a.method.slot !== b.method.slot)
  ) {
    return false;
  }
  if (a.culpritIds.length !== b.culpritIds.length) {
    return false;
  }
  const sortedA = [...a.culpritIds].sort();
  const sortedB = [...b.culpritIds].sort();
  return sortedA.every((id, idx) => id === sortedB[idx]);
}

function isExactSuspectSet(
  accusedIds: readonly string[],
  culpritIds: readonly string[],
): boolean {
  if (accusedIds.length !== culpritIds.length) {
    return false;
  }
  const culpritSet = new Set(culpritIds);
  return accusedIds.every((id) => culpritSet.has(id));
}

/** Create a fresh JSON-serializable SessionRecord for the given Case. */
export function createSession(c: Case, nowMs: number): SessionRecord {
  return {
    schemaVersion: 1,
    caseKey: `${c.subredditId}:${c.date}`,
    date: c.date,
    startedAt: nowMs,
    inspectedObjectIds: [],
    askedSuspectIds: [],
    refutedStatementIds: [],
    credibility: MAX_CREDIBILITY,
    triesLeft: MAX_TRIES,
    wrongAccusations: [],
    log: [],
    done: false,
    finishedAt: null,
    result: null,
    shared: false,
  };
}

/** Inspect one of the 7 crime-scene hotspots. */
export function inspect(
  c: Case,
  s: SessionRecord,
  objectId: string,
  nowMs: number,
): EngineResult<InspectResponse> {
  if (s.done) {
    return err('CASE_ALREADY_FINISHED', 'Case session is already finished.');
  }
  if (!objectId) {
    return err('BAD_REQUEST', 'objectId is required.');
  }

  const sceneObj: SceneObject | undefined = c.sceneObjects.find(
    (obj) => obj.id === objectId,
  );
  if (!sceneObj) {
    return err('NOT_FOUND', `Scene object "${objectId}" not found.`);
  }

  const alreadyInspected = s.inspectedObjectIds.includes(sceneObj.id);
  const nextSession = cloneSessionBase(s);
  if (!alreadyInspected) {
    nextSession.inspectedObjectIds.push(sceneObj.id);
  }

  let publicEvidence: PublicEvidence | null = null;
  let evidenceId: string | null = null;

  if (sceneObj.kind === 'evidence' && sceneObj.evidenceId !== undefined) {
    const ev: Evidence | undefined = c.evidence.find(
      (item) => item.id === sceneObj.evidenceId,
    );
    if (!ev) {
      return err(
        'INTERNAL_ERROR',
        `Missing evidence "${sceneObj.evidenceId}" for scene object "${sceneObj.id}".`,
      );
    }
    evidenceId = ev.id;
    publicEvidence = toPublicEvidence(ev, sceneObj.id);
  }

  nextSession.log.push({
    t: nowMs,
    type: 'inspect',
    objectId: sceneObj.id,
    evidenceId,
    ok: true,
  });

  const text = publicEvidence
    ? publicEvidence.foundText
    : { key: sceneObj.textKey, params: { ...sceneObj.params } };

  return {
    ok: true,
    session: nextSession,
    response: {
      v: 1,
      objectId: sceneObj.id,
      alreadyInspected,
      evidence: publicEvidence,
      text,
    },
  };
}

/** Interrogate a suspect to hear their 2 initial statements plus unlocked bonus statements. */
export function ask(
  c: Case,
  s: SessionRecord,
  suspectId: string,
  nowMs: number,
): EngineResult<AskResponse> {
  if (s.done) {
    return err('CASE_ALREADY_FINISHED', 'Case session is already finished.');
  }
  if (!suspectId) {
    return err('BAD_REQUEST', 'suspectId is required.');
  }

  const suspectExists = c.suspects.some((sus) => sus.id === suspectId);
  if (!suspectExists) {
    return err('NOT_FOUND', `Suspect "${suspectId}" not found.`);
  }

  const nextSession = cloneSessionBase(s);
  if (!nextSession.askedSuspectIds.includes(suspectId)) {
    nextSession.askedSuspectIds.push(suspectId);
  }

  nextSession.log.push({
    t: nowMs,
    type: 'ask',
    suspectId,
    ok: true,
  });

  const statements = getPublicStatementsForSuspect(
    c,
    suspectId,
    nextSession.refutedStatementIds,
  );

  return {
    ok: true,
    session: nextSession,
    response: {
      v: 1,
      suspectId,
      statements,
    },
  };
}

/** Challenge (Bantah!) a heard statement using a found piece of evidence. */
export function refute(
  c: Case,
  s: SessionRecord,
  statementId: string,
  evidenceId: string,
  nowMs: number,
): EngineResult<RefuteResponse> {
  if (s.done) {
    return err('CASE_ALREADY_FINISHED', 'Case session is already finished.');
  }
  if (!statementId || !evidenceId) {
    return err('BAD_REQUEST', 'statementId and evidenceId are required.');
  }

  const stmt = c.statements.find((st) => st.id === statementId);
  if (!stmt) {
    return err('NOT_FOUND', `Statement "${statementId}" not found.`);
  }

  const ev = c.evidence.find((item) => item.id === evidenceId);
  if (!ev) {
    return err('NOT_FOUND', `Evidence "${evidenceId}" not found.`);
  }

  if (s.credibility <= 0) {
    return err('NO_CREDIBILITY', 'No credibility remaining for refutation.');
  }

  if (
    !hasHeardStatement(s, stmt) ||
    !hasFoundEvidence(c, s.inspectedObjectIds, ev.id)
  ) {
    return err(
      'INVALID_ACTION_ORDER',
      'Statement must be heard and evidence must be found before refuting.',
    );
  }

  if (s.refutedStatementIds.includes(stmt.id)) {
    return err(
      'ALREADY_REFUTED',
      `Statement "${stmt.id}" has already been refuted.`,
    );
  }

  // Fake evidence never counts as a valid refutation.
  const correct = ev.fake !== true && ev.refutes === stmt.id;
  const nextSession = cloneSessionBase(s);

  nextSession.log.push({
    t: nowMs,
    type: 'refute',
    statementId: stmt.id,
    evidenceId: ev.id,
    ok: correct,
  });

  if (correct) {
    nextSession.refutedStatementIds.push(stmt.id);
    const nextRefutedSet = new Set(nextSession.refutedStatementIds);
    const unlockedBonus = c.statements.find(
      (st) => st.isBonus && st.unlockedByStmtId === stmt.id,
    );
    const newStatement: PublicStatement | null = unlockedBonus
      ? toPublicStatement(unlockedBonus, nextRefutedSet)
      : null;

    return {
      ok: true,
      session: nextSession,
      response: {
        v: 1,
        correct: true,
        newStatement,
        credibility: nextSession.credibility,
        feedback: { key: 'case.refute.correct', params: {} },
      },
    };
  }

  nextSession.credibility = Math.max(0, nextSession.credibility - 1);

  return {
    ok: true,
    session: nextSession,
    response: {
      v: 1,
      correct: false,
      newStatement: null,
      credibility: nextSession.credibility,
      feedback: { key: 'case.refute.wrong', params: {} },
    },
  };
}

/** Submit a final accusation (up to 3 tries). */
export function accuse(
  c: Case,
  s: SessionRecord,
  input: AccuseInput,
  nowMs: number,
): EngineResult<AccuseResponse> {
  if (s.done) {
    return err('CASE_ALREADY_FINISHED', 'Case session is already finished.');
  }
  if (s.triesLeft <= 0) {
    return err('NO_TRIES_LEFT', 'No accusation tries remaining.');
  }

  if (
    !Array.isArray(input.culpritIds) ||
    input.culpritIds.length !== c.twist.culpritCount
  ) {
    return err(
      'INVALID_CULPRIT_COUNT',
      `Expected ${c.twist.culpritCount} culprit ID(s), got ${Array.isArray(input.culpritIds) ? input.culpritIds.length : 0}.`,
    );
  }

  if (new Set(input.culpritIds).size !== input.culpritIds.length) {
    return err('BAD_REQUEST', 'culpritIds must not contain duplicates.');
  }

  const suspectIds = new Set(c.suspects.map((sus) => sus.id));
  for (const id of input.culpritIds) {
    if (!suspectIds.has(id)) {
      return err('NOT_FOUND', `Suspect "${id}" not found.`);
    }
  }

  if (input.method !== null) {
    if (
      !c.rooms.includes(input.method.room) ||
      !c.slots.includes(input.method.slot)
    ) {
      return err(
        'BAD_REQUEST',
        `Invalid method "${input.method.room}@${input.method.slot}".`,
      );
    }
  }

  if (input.keyEvidenceId !== null) {
    const evExists = c.evidence.some((ev) => ev.id === input.keyEvidenceId);
    if (!evExists) {
      return err(
        'NOT_FOUND',
        `Evidence "${input.keyEvidenceId}" not found.`,
      );
    }
    if (!hasFoundEvidence(c, s.inspectedObjectIds, input.keyEvidenceId)) {
      return err(
        'INVALID_ACTION_ORDER',
        'Key evidence must be found before accusing with it.',
      );
    }
  }

  if (s.wrongAccusations.some((prev) => isSameAccusation(prev, input))) {
    return err(
      'DUPLICATE_ACCUSATION',
      'This exact accusation has already been tried.',
    );
  }

  const nextSession = cloneSessionBase(s);
  const correct = isExactSuspectSet(input.culpritIds, c.culprits);
  const methodCorrect =
    input.method !== null &&
    input.method.room === c.method.room &&
    input.method.slot === c.method.slot;
  const keyEvidenceCorrect =
    input.keyEvidenceId !== null &&
    c.keyEvidenceIds.includes(input.keyEvidenceId);
  const perfect = correct && methodCorrect && keyEvidenceCorrect;

  nextSession.log.push({
    t: nowMs,
    type: 'accuse',
    culpritIds: [...input.culpritIds],
    method: cloneMethod(input.method),
    keyEvidenceId: input.keyEvidenceId,
    ok: correct,
  });

  if (correct) {
    const outcome: CaseOutcome = perfect ? 'PERFECT' : 'CASE_CLOSED';
    nextSession.done = true;
    nextSession.finishedAt = nowMs;
    nextSession.result = buildEngineCaseResult(c, nextSession, outcome, nowMs);

    return {
      ok: true,
      session: nextSession,
      response: {
        v: 1,
        correct: true,
        perfect,
        triesLeft: nextSession.triesLeft,
        result: structuredClone(nextSession.result),
      },
    };
  }

  nextSession.triesLeft = Math.max(0, nextSession.triesLeft - 1);
  nextSession.wrongAccusations.push({
    culpritIds: [...input.culpritIds],
    method: cloneMethod(input.method),
    keyEvidenceId: input.keyEvidenceId,
  });

  if (nextSession.triesLeft === 0) {
    nextSession.done = true;
    nextSession.finishedAt = nowMs;
    nextSession.result = buildEngineCaseResult(
      c,
      nextSession,
      'COLD_CASE',
      nowMs,
    );

    return {
      ok: true,
      session: nextSession,
      response: {
        v: 1,
        correct: false,
        perfect: false,
        triesLeft: 0,
        result: structuredClone(nextSession.result),
      },
    };
  }

  return {
    ok: true,
    session: nextSession,
    response: {
      v: 1,
      correct: false,
      perfect: false,
      triesLeft: nextSession.triesLeft,
      result: null,
    },
  };
}

/**
 * Project a SessionRecord into the client-safe SessionState for `/api/init`.
 * Reveal/result is strictly withheld (`null`) until `s.done === true`.
 */
export function toSessionState(
  c: Case,
  s: SessionRecord,
  nowMs: number,
): SessionState {
  const progress: CaseProgress = {
    inspectedObjectIds: s.inspectedObjectIds,
    askedSuspectIds: s.askedSuspectIds,
    refutedStatementIds: s.refutedStatementIds,
  };

  const endMs = s.done && s.finishedAt !== null ? s.finishedAt : nowMs;
  const elapsedSec = Math.max(0, Math.floor((endMs - s.startedAt) / 1000));

  return {
    startedAt: s.startedAt,
    elapsedSec,
    credibility: s.credibility,
    maxCredibility: MAX_CREDIBILITY,
    triesLeft: s.triesLeft,
    maxTries: MAX_TRIES,
    inspectedObjectIds: [...s.inspectedObjectIds],
    evidence: getPublicEvidenceForProgress(c, progress),
    askedSuspectIds: [...s.askedSuspectIds],
    statements: getPublicStatementsForProgress(c, progress),
    refutedStatementIds: [...s.refutedStatementIds],
    wrongAccusations: s.wrongAccusations.map(cloneAttempt),
    done: s.done,
    shared: s.shared,
    result: s.done && s.result ? structuredClone(s.result) : null,
  };
}
