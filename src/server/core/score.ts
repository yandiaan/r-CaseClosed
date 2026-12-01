import type { CaseOutcome, ScoreBreakdown } from '../../shared/types/api';
import type { SessionAction, SessionRecord } from './engine';
import type { Case, Evidence, Statement } from './types';

export interface EvaluatedScore {
  outcome: CaseOutcome | null;
  elapsedSec: number;
  score: number;
  scoreBreakdown: ScoreBreakdown;
}

const MAX_CREDIBILITY = 3;
const MAX_TRIES = 3;

function isExactSuspectSet(
  accusedIds: readonly string[],
  culpritIds: readonly string[],
): boolean {
  if (accusedIds.length !== culpritIds.length) {
    return false;
  }
  const culpritSet = new Set(culpritIds);
  const seen = new Set<string>();
  for (const id of accusedIds) {
    if (!culpritSet.has(id) || seen.has(id)) {
      return false;
    }
    seen.add(id);
  }
  return seen.size === culpritSet.size;
}

/**
 * Compute final rounded integer score from a ScoreBreakdown per PRD 2.4.
 * Failed / unsolved sessions (`base === 0`) always yield `0`.
 */
export function computeFinalScore(breakdown: ScoreBreakdown): number {
  if (breakdown.base === 0) {
    return 0;
  }
  const raw = Math.max(
    0,
    breakdown.base +
      breakdown.wrongAccusationPenalty +
      breakdown.correctRefuteBonus +
      breakdown.wrongRefutePenalty +
      breakdown.perfectBonus +
      breakdown.timeBonus,
  );
  return Math.round(raw * breakdown.multiplier);
}

function replayScoreFromLog(
  c: Case,
  startedAt: number,
  log: readonly SessionAction[],
): EvaluatedScore {
  const suspectIds = new Set(c.suspects.map((sus) => sus.id));
  const stmtById = new Map<string, Statement>(
    c.statements.map((st) => [st.id, st]),
  );
  const evById = new Map<string, Evidence>(
    c.evidence.map((ev) => [ev.id, ev]),
  );
  const sceneObjById = new Map(
    c.sceneObjects.map((obj) => [obj.id, obj]),
  );
  const keyEvidenceSet = new Set(c.keyEvidenceIds);

  const foundEvidenceIds = new Set<string>();
  const refutedStatementIds = new Set<string>();
  let credibility = MAX_CREDIBILITY;
  let triesLeft = MAX_TRIES;
  let wrongAccusations = 0;
  let correctRefutes = 0;
  let wrongRefutes = 0;
  let outcome: CaseOutcome | null = null;
  let finishedAt: number | null = null;

  for (const entry of log) {
    if (outcome !== null) {
      break;
    }

    if (entry.type === 'inspect') {
      const sceneObj = sceneObjById.get(entry.objectId);
      if (
        sceneObj &&
        sceneObj.kind === 'evidence' &&
        sceneObj.evidenceId !== undefined &&
        evById.has(sceneObj.evidenceId)
      ) {
        foundEvidenceIds.add(sceneObj.evidenceId);
      }
      continue;
    }

    if (entry.type === 'refute') {
      if (credibility <= 0) {
        continue;
      }
      const stmt = stmtById.get(entry.statementId);
      const ev = evById.get(entry.evidenceId);
      if (!stmt || !ev || refutedStatementIds.has(stmt.id)) {
        continue;
      }
      // Fake evidence never counts as a valid refutation.
      const isCorrect = ev.fake !== true && ev.refutes === stmt.id;
      if (isCorrect) {
        correctRefutes += 1;
        refutedStatementIds.add(stmt.id);
      } else {
        wrongRefutes += 1;
        credibility = Math.max(0, credibility - 1);
      }
      continue;
    }

    if (entry.type === 'accuse') {
      if (triesLeft <= 0) {
        continue;
      }
      if (entry.culpritIds.length !== c.twist.culpritCount) {
        continue;
      }
      const uniqueIds = new Set(entry.culpritIds);
      if (
        uniqueIds.size !== entry.culpritIds.length ||
        entry.culpritIds.some((id) => !suspectIds.has(id))
      ) {
        continue;
      }

      const culpritsCorrect = isExactSuspectSet(entry.culpritIds, c.culprits);
      if (culpritsCorrect) {
        const methodCorrect =
          entry.method !== null &&
          entry.method.room === c.method.room &&
          entry.method.slot === c.method.slot;
        const keyEvidenceCorrect =
          entry.keyEvidenceId !== null &&
          keyEvidenceSet.has(entry.keyEvidenceId) &&
          foundEvidenceIds.has(entry.keyEvidenceId);
        outcome = methodCorrect && keyEvidenceCorrect ? 'PERFECT' : 'CASE_CLOSED';
        finishedAt = entry.t;
      } else {
        wrongAccusations += 1;
        triesLeft = Math.max(0, triesLeft - 1);
        if (triesLeft === 0) {
          outcome = 'COLD_CASE';
          finishedAt = entry.t;
        }
      }
    }
  }

  const solved = outcome === 'CASE_CLOSED' || outcome === 'PERFECT';
  const elapsedSec =
    finishedAt !== null
      ? Math.max(0, Math.floor((finishedAt - startedAt) / 1000))
      : 0;

  const base = solved ? 1000 : 0;
  const wrongAccusationPenalty =
    wrongAccusations === 0 ? 0 : -250 * wrongAccusations;
  const correctRefuteBonus = 100 * correctRefutes;
  const wrongRefutePenalty = wrongRefutes === 0 ? 0 : -50 * wrongRefutes;
  const perfectBonus = outcome === 'PERFECT' ? 300 : 0;
  const timeBonus = solved ? Math.max(0, 300 - 2 * elapsedSec) : 0;
  const multiplier = c.twist.scoreMultiplier;

  const scoreBreakdown: ScoreBreakdown = {
    base,
    wrongAccusations,
    wrongAccusationPenalty,
    correctRefutes,
    correctRefuteBonus,
    wrongRefutes,
    wrongRefutePenalty,
    perfectBonus,
    timeBonus,
    multiplier,
  };

  return {
    outcome,
    elapsedSec,
    score: computeFinalScore(scoreBreakdown),
    scoreBreakdown,
  };
}

/**
 * Recompute outcome, elapsedSec, final score, and ScoreBreakdown ONLY from
 * the session's append-only action log and internal Case truth (US-7).
 */
export function evaluateSessionScore(
  c: Case,
  s: Pick<SessionRecord, 'startedAt' | 'log'>,
): EvaluatedScore {
  return replayScoreFromLog(c, s.startedAt, s.log);
}

/**
 * Recompute ScoreBreakdown ONLY from the session's action log + Case truth (US-7, PRD 2.4).
 */
export function computeScore(
  c: Case,
  s: Pick<SessionRecord, 'startedAt' | 'log'>,
): ScoreBreakdown {
  return replayScoreFromLog(c, s.startedAt, s.log).scoreBreakdown;
}
