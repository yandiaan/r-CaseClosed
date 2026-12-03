import { describe, expect, it } from 'vitest';
import { generateCase } from '../../src/server/core/caseGenerator';
import { countDistinctOutcomes, solveCase } from '../../src/server/core/solver';
import type { Case, Evidence, SuspectTruth, TwistId } from '../../src/server/core/types';

const TWIST_DATES: ReadonlyArray<{ date: string; twistId: TwistId; caseNo: number }> = [
  { date: '2026-12-07', twistId: 'mon_warmup', caseNo: 7 },
  { date: '2026-12-01', twistId: 'tue_fake_evidence', caseNo: 1 },
  { date: '2026-12-02', twistId: 'wed_accomplices', caseNo: 2 },
  { date: '2026-12-03', twistId: 'thu_normal', caseNo: 3 },
  { date: '2026-12-04', twistId: 'fri_normal', caseNo: 4 },
  { date: '2026-12-05', twistId: 'sat_time_attack', caseNo: 5 },
  { date: '2026-12-06', twistId: 'sun_cold_case', caseNo: 6 },
];

function evidenceMatches(ev: Evidence, truth: SuspectTruth): boolean {
  if (ev.kind === 'keycard') {
    return (
      ev.location !== undefined &&
      truth.room === ev.location.room &&
      truth.slot === ev.location.slot
    );
  }
  return truth.traits[ev.kind];
}

function assertCaseInvariants(c: Case): void {
  expect(c.rooms).toHaveLength(4);
  expect(c.slots).toEqual(['01:00', '02:00', '03:00', '04:00']);
  expect(c.suspects).toHaveLength(c.twist.suspectCount);
  expect(c.culprits).toHaveLength(c.twist.culpritCount);

  for (const s of c.suspects) {
    expect(s.name.startsWith('u/')).toBe(false);
    expect(s.look.skin).toMatch(/^#[0-9a-f]{6}$/i);
    expect(s.look.hair).toMatch(/^#[0-9a-f]{6}$/i);
    expect(s.look.shirt).toMatch(/^#[0-9a-f]{6}$/i);
    expect(s.look.style).toBeGreaterThanOrEqual(0);
    expect(s.look.style).toBeLessThan(4);
    expect(s.look.acc).toBeGreaterThanOrEqual(0);
    expect(s.look.acc).toBeLessThan(3);

    const initStmts = c.statements.filter((st) => st.by === s.id && !st.isBonus);
    expect(initStmts).toHaveLength(2);
  }

  // Scene objects = 7 (3-4 evidence objects + decoys)
  expect(c.sceneObjects).toHaveLength(7);
  expect(c.evidence.length).toBeGreaterThanOrEqual(3);
  expect(c.evidence.length).toBeLessThanOrEqual(4);
  expect(c.evidence.length + c.decoys.length).toBe(7);

  // Fake evidence count matches twist
  const fakeEvidence = c.evidence.filter((ev) => ev.fake === true);
  expect(fakeEvidence).toHaveLength(c.twist.fakeEvidenceCount);

  // i18n keys follow TASKS.md 0.5
  const venue = (['radio', 'archive', 'rail', 'cinema'] as const)[(c.caseNo - 1) % 4]!;
  const field = venue === 'rail' || venue === 'cinema';
  const theme = field ? `case.${venue}.theme` : `case.theme.${c.theme.id}`;
  expect(c.theme.titleKey).toBe(`${theme}.title`);
  expect(c.theme.briefKey).toBe(`${theme}.brief`);
  expect(c.theme.verbKey).toBe(`${theme}.verb`);
  expect(c.theme.params.sub).toBe(c.subredditName);
  if (field) expect(c.rooms.every(room => room.startsWith(venue + '_'))).toBe(true);
  expect(c.twist.nameKey).toBe(`case.twist.${c.twist.id}.name`);
  expect(c.twist.descKey).toBe(`case.twist.${c.twist.id}.desc`);

  const propPrefix = venue === 'radio' ? 'case' : `case.${venue}`;
  const localEvidence = field ? ['cat', 'night', 'mod', 'keycard'] : ['cat', 'night', 'mod'];
  for (const ev of c.evidence) {
    const prefix = localEvidence.includes(ev.kind) ? propPrefix : 'case';
    expect(ev.nameKey).toBe(`${prefix}.ev.${ev.kind}.name`);
    expect(ev.foundKey).toBe(`${prefix}.ev.${ev.kind}.found`);
  }
  for (const dec of c.decoys) {
    expect(dec.textKey).toBe(`${propPrefix}.decoy.${dec.objectId}`);
  }
  for (const st of c.statements) {
    const relation = st.by === st.subj ? 'self' : 'other';
    if (st.value.kind === 'trait') {
      expect(st.textKey).toBe(
        `${field && ['mod', 'night'].includes(st.value.trait) ? 'case.field' : 'case'}.stmt.${st.value.trait}.${relation}.${st.value.value ? 'true' : 'false'}`,
      );
      if (relation === 'other') {
        expect(typeof st.params.o).toBe('string');
      }
    } else {
      expect(st.textKey).toBe(
        `case.stmt.location.${relation}.${st.value.asserted ? 'true' : 'false'}`,
      );
      expect(typeof st.params.room).toBe('string');
      expect(typeof st.params.slot).toBe('string');
    }
  }

  // Acceptance filter: >= 1 decoy suspect matches >= 2 real evidences
  const realEvidence = c.evidence.filter((ev) => !ev.fake);
  const decoysMatching2 = c.suspects
    .filter((s) => !c.culprits.includes(s.id))
    .filter(
      (s) =>
        realEvidence.filter((ev) => evidenceMatches(ev, c.truth[s.id]!)).length >=
        2,
    );
  expect(decoysMatching2.length).toBeGreaterThanOrEqual(1);

  // Acceptance filter: every key evidence refutes >= 1 lying initial statement and unlocks a bonus statement
  expect(c.keyEvidenceIds.length).toBeGreaterThanOrEqual(1);
  for (const keyId of c.keyEvidenceIds) {
    const ev = c.evidence.find((e) => e.id === keyId);
    expect(ev).toBeDefined();
    expect(ev!.fake).not.toBe(true);
    expect(ev!.refutes).toBeDefined();
    const refutedStmt = c.statements.find((st) => st.id === ev!.refutes);
    expect(refutedStmt).toBeDefined();
    expect(refutedStmt!.isLie).toBe(true);
    expect(refutedStmt!.isBonus).toBe(false);
    const bonus = c.statements.find(
      (st) => st.isBonus && st.unlockedByStmtId === refutedStmt!.id,
    );
    expect(bonus).toBeDefined();
  }

  // Solver uniqueness: exactly 1 hypothesis & 1 (culprits, method) outcome
  const initSolutions = solveCase(c, false);
  expect(initSolutions).toHaveLength(1);
  expect(countDistinctOutcomes(initSolutions)).toBe(1);
  expect(initSolutions[0]!.culprits).toEqual(c.culprits);
  expect(initSolutions[0]!.method).toEqual(c.method);

  const fullSolutions = solveCase(c, true);
  expect(fullSolutions).toHaveLength(1);
  expect(countDistinctOutcomes(fullSolutions)).toBe(1);
}

describe('caseGenerator + solver v2', () => {
  it('is deterministic: same input produces byte-identical Case JSON', () => {
    const input = {
      secret: 'test-secret-key',
      subredditId: 't5_caseclosed',
      subredditName: 'r/CaseClosed',
      date: '2026-12-01',
    };
    const first = generateCase(input);
    const second = generateCase(input);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));

    const diffSecret = generateCase({ ...input, secret: 'other-secret' });
    expect(JSON.stringify(diffSecret)).not.toBe(JSON.stringify(first));
  });

  it.each(TWIST_DATES)(
    'generates valid solvable case for $twistId on $date',
    ({ date, twistId, caseNo }) => {
      const generated = generateCase({
        secret: 'daily-smoke-secret',
        subredditId: 't5_testsub',
        subredditName: 'r/TestSub',
        date,
      });

      expect(generated.date).toBe(date);
      expect(generated.caseNo).toBe(caseNo);
      expect(generated.twist.id).toBe(twistId);
      if (twistId === 'sat_time_attack') {
        expect(generated.twist.timeAttack).toBe(true);
        expect(generated.twist.scoreMultiplier).toBe(1.5);
      } else {
        expect(generated.twist.timeAttack).toBe(false);
        expect(generated.twist.scoreMultiplier).toBe(1);
      }

      assertCaseInvariants(generated);
    },
  );

  it.each(TWIST_DATES)(
    'produces 100% unique solutions across 500 seeds for $twistId',
    ({ date, twistId }) => {
      const fingerprints = new Set<string>();
      for (let i = 0; i < 500; i++) {
        const c = generateCase({
          secret: `smoke-seed-${i}`,
          subredditId: 't5_bench',
          subredditName: 'r/Bench',
          date,
        });
        expect(c.twist.id).toBe(twistId);
        const sols = solveCase(c, false);
        expect(sols).toHaveLength(1);
        expect(countDistinctOutcomes(sols)).toBe(1);
        expect(sols[0]!.culprits).toEqual(c.culprits);
        expect(sols[0]!.method).toEqual(c.method);

        const fp = `${c.theme.id}|${c.culprits.join(',')}|${c.method.room}@${c.method.slot}|${c.statements
          .filter((s) => !s.isBonus)
          .map((s) => s.textKey)
          .join(';')}`;
        fingerprints.add(fp);
      }
      expect(fingerprints.size).toBeGreaterThan(450);
    },
  );
});
