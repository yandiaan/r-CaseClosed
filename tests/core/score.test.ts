import { describe, expect, it } from 'vitest';
import { generateCase } from '../../src/server/core/caseGenerator';
import {
  accuse,
  ask,
  createSession,
  inspect,
  refute,
  type SessionRecord,
} from '../../src/server/core/engine';
import {
  computeFinalScore,
  computeScore,
  evaluateSessionScore,
} from '../../src/server/core/score';
import type { ScoreBreakdown } from '../../src/shared/types/api';

function makeTuesdayCase() {
  return generateCase({
    secret: 'mock-secret',
    subredditId: 't5_mock',
    subredditName: 'CaseClosedTest',
    date: '2026-12-01', // tue_fake_evidence (multiplier 1)
  });
}

function makeSaturdayCase() {
  return generateCase({
    secret: 'sat-score-secret',
    subredditId: 't5_score',
    subredditName: 'r/ScoreTest',
    date: '2026-12-05', // sat_time_attack (multiplier 1.5)
  });
}

describe('score.ts — PRD 2.4 server-side scoring', () => {
  it.each<{
    name: string;
    isSaturday: boolean;
    outcomeType: 'PERFECT' | 'CASE_CLOSED' | 'COLD_CASE';
    elapsedSec: number;
    wrongAccusations: number;
    correctRefutes: number;
    wrongRefutes: number;
    expectedScore: number;
    expectedBreakdown: ScoreBreakdown;
  }>([
    {
      name: 'instant PERFECT with 1 correct refute',
      isSaturday: false,
      outcomeType: 'PERFECT',
      elapsedSec: 0,
      wrongAccusations: 0,
      correctRefutes: 1,
      wrongRefutes: 0,
      expectedScore: 1700,
      expectedBreakdown: {
        base: 1000,
        wrongAccusations: 0,
        wrongAccusationPenalty: 0,
        correctRefutes: 1,
        correctRefuteBonus: 100,
        wrongRefutes: 0,
        wrongRefutePenalty: 0,
        perfectBonus: 300,
        timeBonus: 300,
        multiplier: 1,
      },
    },
    {
      name: 'PERFECT at 70s with 1 correct refute (matches mock)',
      isSaturday: false,
      outcomeType: 'PERFECT',
      elapsedSec: 70,
      wrongAccusations: 0,
      correctRefutes: 1,
      wrongRefutes: 0,
      expectedScore: 1560,
      expectedBreakdown: {
        base: 1000,
        wrongAccusations: 0,
        wrongAccusationPenalty: 0,
        correctRefutes: 1,
        correctRefuteBonus: 100,
        wrongRefutes: 0,
        wrongRefutePenalty: 0,
        perfectBonus: 300,
        timeBonus: 160,
        multiplier: 1,
      },
    },
    {
      name: 'CASE_CLOSED at 95s with 1 wrong accusation and 1 correct refute (matches mock)',
      isSaturday: false,
      outcomeType: 'CASE_CLOSED',
      elapsedSec: 95,
      wrongAccusations: 1,
      correctRefutes: 1,
      wrongRefutes: 0,
      expectedScore: 960,
      expectedBreakdown: {
        base: 1000,
        wrongAccusations: 1,
        wrongAccusationPenalty: -250,
        correctRefutes: 1,
        correctRefuteBonus: 100,
        wrongRefutes: 0,
        wrongRefutePenalty: 0,
        perfectBonus: 0,
        timeBonus: 110,
        multiplier: 1,
      },
    },
    {
      name: 'CASE_CLOSED at 150s+ has timeBonus clamped to 0',
      isSaturday: false,
      outcomeType: 'CASE_CLOSED',
      elapsedSec: 150,
      wrongAccusations: 0,
      correctRefutes: 0,
      wrongRefutes: 1,
      expectedScore: 950,
      expectedBreakdown: {
        base: 1000,
        wrongAccusations: 0,
        wrongAccusationPenalty: 0,
        correctRefutes: 0,
        correctRefuteBonus: 0,
        wrongRefutes: 1,
        wrongRefutePenalty: -50,
        perfectBonus: 0,
        timeBonus: 0,
        multiplier: 1,
      },
    },
    {
      name: 'COLD_CASE always yields score 0 even with refutes',
      isSaturday: false,
      outcomeType: 'COLD_CASE',
      elapsedSec: 180,
      wrongAccusations: 3,
      correctRefutes: 1,
      wrongRefutes: 2,
      expectedScore: 0,
      expectedBreakdown: {
        base: 0,
        wrongAccusations: 3,
        wrongAccusationPenalty: -750,
        correctRefutes: 1,
        correctRefuteBonus: 100,
        wrongRefutes: 2,
        wrongRefutePenalty: -100,
        perfectBonus: 0,
        timeBonus: 0,
        multiplier: 1,
      },
    },
    {
      name: 'sat_time_attack applies x1.5 multiplier on PERFECT',
      isSaturday: true,
      outcomeType: 'PERFECT',
      elapsedSec: 40,
      wrongAccusations: 0,
      correctRefutes: 1,
      wrongRefutes: 1,
      // (1000 + 100 - 50 + 300 + 220) * 1.5 = 1570 * 1.5 = 2355
      expectedScore: 2355,
      expectedBreakdown: {
        base: 1000,
        wrongAccusations: 0,
        wrongAccusationPenalty: 0,
        correctRefutes: 1,
        correctRefuteBonus: 100,
        wrongRefutes: 1,
        wrongRefutePenalty: -50,
        perfectBonus: 300,
        timeBonus: 220,
        multiplier: 1.5,
      },
    },
    {
      name: 'sat_time_attack COLD_CASE still yields score 0',
      isSaturday: true,
      outcomeType: 'COLD_CASE',
      elapsedSec: 55,
      wrongAccusations: 3,
      correctRefutes: 0,
      wrongRefutes: 0,
      expectedScore: 0,
      expectedBreakdown: {
        base: 0,
        wrongAccusations: 3,
        wrongAccusationPenalty: -750,
        correctRefutes: 0,
        correctRefuteBonus: 0,
        wrongRefutes: 0,
        wrongRefutePenalty: 0,
        perfectBonus: 0,
        timeBonus: 0,
        multiplier: 1.5,
      },
    },
  ])(
    '$name',
    ({
      isSaturday,
      outcomeType,
      elapsedSec,
      wrongAccusations,
      correctRefutes,
      wrongRefutes,
      expectedScore,
      expectedBreakdown,
    }) => {
      const c = isSaturday ? makeSaturdayCase() : makeTuesdayCase();
      const startedAt = 1_700_000_000_000;
      const s = createSession(c, startedAt);

      const keyEvId = c.keyEvidenceIds[0]!;
      const keyEv = c.evidence.find((e) => e.id === keyEvId)!;
      const keyStmtId = keyEv.refutes!;
      const nonRefutingStmt = c.statements.find(
        (st) => !st.isBonus && st.id !== keyStmtId,
      )!;
      const innocentSuspects = c.suspects
        .filter((sus) => !c.culprits.includes(sus.id))
        .map((sus) => sus.id);

      let cur = s;
      // Add correct refutes (at most 1 key refute needed here)
      if (correctRefutes > 0) {
        const obj = c.sceneObjects.find((o) => o.evidenceId === keyEvId)!;
        const stmt = c.statements.find((st) => st.id === keyStmtId)!;
        cur = (inspect(c, cur, obj.id, startedAt + 1000) as { session: SessionRecord }).session;
        cur = (ask(c, cur, stmt.by, startedAt + 2000) as { session: SessionRecord }).session;
        cur = (refute(c, cur, keyStmtId, keyEvId, startedAt + 3000) as { session: SessionRecord }).session;
      }

      // Add wrong refutes
      if (wrongRefutes > 0) {
        const obj = c.sceneObjects.find((o) => o.evidenceId === keyEvId)!;
        cur = (inspect(c, cur, obj.id, startedAt + 3100) as { session: SessionRecord }).session;
        cur = (ask(c, cur, nonRefutingStmt.by, startedAt + 3200) as { session: SessionRecord }).session;
        for (let i = 0; i < wrongRefutes; i++) {
          // Use distinct statements if needed so ALREADY_REFUTED doesn't trigger
          const targetStmt = c.statements.filter(
            (st) => !st.isBonus && st.id !== keyStmtId,
          )[i]!;
          cur = (ask(c, cur, targetStmt.by, startedAt + 3300 + i) as { session: SessionRecord }).session;
          cur = (refute(c, cur, targetStmt.id, keyEvId, startedAt + 3500 + i) as { session: SessionRecord }).session;
        }
      }

      // Add wrong accusations
      for (let i = 0; i < wrongAccusations; i++) {
        const wrongPick = [innocentSuspects[i % innocentSuspects.length]!];
        cur = (
          accuse(
            c,
            cur,
            {
              culpritIds: wrongPick,
              method: c.rooms[i] ? { room: c.rooms[i]!, slot: '01:00' } : null,
              keyEvidenceId: null,
            },
            startedAt + 4000 + i,
          ) as { session: SessionRecord }
        ).session;
      }

      const finishMs = startedAt + elapsedSec * 1000;
      if (outcomeType !== 'COLD_CASE') {
        cur = (
          accuse(
            c,
            cur,
            {
              culpritIds: c.culprits,
              method: outcomeType === 'PERFECT' ? c.method : null,
              keyEvidenceId: outcomeType === 'PERFECT' ? keyEvId : null,
            },
            finishMs,
          ) as { session: SessionRecord }
        ).session;
      } else if (wrongAccusations === 3) {
        // Adjust final wrong accuse timestamp in log to match desired elapsedSec
        const lastIdx = cur.log.length - 1;
        cur = {
          ...cur,
          finishedAt: finishMs,
          log: cur.log.map((entry, idx) =>
            idx === lastIdx ? { ...entry, t: finishMs } : entry,
          ),
        };
      }

      const breakdown = computeScore(c, cur);
      expect(breakdown).toEqual(expectedBreakdown);

      const evaluated = evaluateSessionScore(c, cur);
      expect(evaluated.score).toBe(expectedScore);
      expect(evaluated.outcome).toBe(outcomeType);
      expect(evaluated.elapsedSec).toBe(elapsedSec);
    },
  );

  it('rounds half-up on fractional multiplier results and clamps negative raw scores', () => {
    const oddBreakdown: ScoreBreakdown = {
      base: 1000,
      wrongAccusations: 0,
      wrongAccusationPenalty: 0,
      correctRefutes: 0,
      correctRefuteBonus: 0,
      wrongRefutes: 0,
      wrongRefutePenalty: 0,
      perfectBonus: 0,
      timeBonus: 1,
      multiplier: 1.5,
    };
    // 1001 * 1.5 = 1501.5 -> 1502
    expect(computeFinalScore(oddBreakdown)).toBe(1502);

    const negativeRawBreakdown: ScoreBreakdown = {
      base: 1000,
      wrongAccusations: 4,
      wrongAccusationPenalty: -1000,
      correctRefutes: 0,
      correctRefuteBonus: 0,
      wrongRefutes: 3,
      wrongRefutePenalty: -150,
      perfectBonus: 0,
      timeBonus: 0,
      multiplier: 1.5,
    };
    expect(computeFinalScore(negativeRawBreakdown)).toBe(0);
  });

  it('recomputes strictly from action log + case truth (ignores tampered summary fields and forged log flags)', () => {
    const c = makeTuesdayCase();
    const startedAt = 1_700_000_000_000;
    const keyEvId = c.keyEvidenceIds[0]!;
    const keyEv = c.evidence.find((e) => e.id === keyEvId)!;
    const keyObj = c.sceneObjects.find((o) => o.evidenceId === keyEvId)!;
    const keyStmtId = keyEv.refutes!;
    const fakeEv = c.evidence.find((e) => e.fake === true)!;
    const nonKeyStmt = c.statements.find(
      (st) => !st.isBonus && st.id !== keyStmtId,
    )!;

    // Tamper with summary fields & forge `ok: true` on a fake evidence refute + duplicate refute
    const tampered: SessionRecord = {
      schemaVersion: 1,
      caseKey: `${c.subredditId}:${c.date}`,
      date: c.date,
      startedAt,
      inspectedObjectIds: [],
      askedSuspectIds: [],
      refutedStatementIds: ['fake_1', 'fake_2', 'fake_3'], // tampered
      credibility: 3, // tampered
      triesLeft: 3, // tampered
      wrongAccusations: [], // tampered
      done: true,
      finishedAt: startedAt + 10_000, // tampered
      shared: false,
      result: null,
      log: [
        // Legitimate inspect of key evidence hotspot before accuse
        {
          t: startedAt + 1_000,
          type: 'inspect',
          objectId: keyObj.id,
          evidenceId: keyEvId,
          ok: true,
        },
        // Forged ok:true using fake evidence against keyStmtId -> must count as WRONG refute!
        {
          t: startedAt + 5_000,
          type: 'refute',
          statementId: keyStmtId,
          evidenceId: fakeEv.id,
          ok: true,
        },
        // Valid refute
        {
          t: startedAt + 10_000,
          type: 'refute',
          statementId: keyStmtId,
          evidenceId: keyEvId,
          ok: true,
        },
        // Duplicate refute on same statement -> must be ignored
        {
          t: startedAt + 12_000,
          type: 'refute',
          statementId: keyStmtId,
          evidenceId: keyEvId,
          ok: true,
        },
        // Wrong accusation (not recorded in tampered.wrongAccusations)
        {
          t: startedAt + 20_000,
          type: 'accuse',
          culpritIds: [c.suspects.find((s) => !c.culprits.includes(s.id))!.id],
          method: null,
          keyEvidenceId: null,
          ok: true,
        },
        // Solve at 80s
        {
          t: startedAt + 80_000,
          type: 'accuse',
          culpritIds: c.culprits,
          method: c.method,
          keyEvidenceId: keyEvId,
          ok: true,
        },
        // Trailing action after case ended -> must be ignored
        {
          t: startedAt + 90_000,
          type: 'refute',
          statementId: nonKeyStmt.id,
          evidenceId: keyEvId,
          ok: true,
        },
      ],
    };

    const evaluated = evaluateSessionScore(c, tampered);
    expect(evaluated.outcome).toBe('PERFECT');
    expect(evaluated.elapsedSec).toBe(80);
    expect(evaluated.scoreBreakdown).toEqual({
      base: 1000,
      wrongAccusations: 1,
      wrongAccusationPenalty: -250,
      correctRefutes: 1,
      correctRefuteBonus: 100,
      wrongRefutes: 1,
      wrongRefutePenalty: -50,
      perfectBonus: 300,
      timeBonus: 140,
      multiplier: 1,
    });
    expect(evaluated.score).toBe(1240);
  });

  it('denies PERFECT when replaying a forged log that accuses with keyEvidenceId without an earlier inspect', () => {
    const c = makeTuesdayCase();
    const startedAt = 1_700_000_000_000;
    const keyEvId = c.keyEvidenceIds[0]!;
    const keyObj = c.sceneObjects.find((o) => o.evidenceId === keyEvId)!;
    const decoyObj = c.sceneObjects.find((o) => o.kind === 'decoy')!;

    // Forged log: decoy inspect with forged evidenceId + accuse before real inspect
    const forged: SessionRecord = {
      schemaVersion: 1,
      caseKey: `${c.subredditId}:${c.date}`,
      date: c.date,
      startedAt,
      inspectedObjectIds: [keyObj.id], // tampered summary field
      askedSuspectIds: [],
      refutedStatementIds: [],
      credibility: 3,
      triesLeft: 3,
      wrongAccusations: [],
      done: true,
      finishedAt: startedAt + 50_000,
      shared: false,
      result: null,
      log: [
        // Decoy hotspot with forged evidenceId must not count as finding keyEvId
        {
          t: startedAt + 10_000,
          type: 'inspect',
          objectId: decoyObj.id,
          evidenceId: keyEvId,
          ok: true,
        },
        {
          t: startedAt + 50_000,
          type: 'accuse',
          culpritIds: c.culprits,
          method: c.method,
          keyEvidenceId: keyEvId,
          ok: true,
        },
        // Inspecting after the accuse entry must not retroactively grant PERFECT
        {
          t: startedAt + 60_000,
          type: 'inspect',
          objectId: keyObj.id,
          evidenceId: keyEvId,
          ok: true,
        },
      ],
    };

    const evaluated = evaluateSessionScore(c, forged);
    expect(evaluated.outcome).toBe('CASE_CLOSED');
    expect(evaluated.scoreBreakdown.perfectBonus).toBe(0);
    // base 1000 + timeBonus (300 - 2*50 = 200) = 1200 (no +300 perfect bonus)
    expect(evaluated.score).toBe(1200);
  });

  it('returns 0 score and 0 base for an unfinished session', () => {
    const c = makeTuesdayCase();
    const s = createSession(c, 1_700_000_000_000);
    const evaluated = evaluateSessionScore(c, s);
    expect(evaluated.outcome).toBeNull();
    expect(evaluated.score).toBe(0);
    expect(evaluated.scoreBreakdown.base).toBe(0);
    expect(evaluated.scoreBreakdown.timeBonus).toBe(0);
  });
});
