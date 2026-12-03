import { describe, expect, it } from 'vitest';
import { generateCase } from '../../src/server/core/caseGenerator';
import { buildCaseReveal } from '../../src/server/core/reveal';
import {
  getPublicEvidenceForProgress,
  getPublicStatementsForProgress,
  getPublicStatementsForSuspect,
  toPublicCase,
  type CaseProgress,
} from '../../src/server/core/toPublicCase';
import type {
  CaseReveal,
  EvidenceKind,
  PublicCase,
  PublicEvidence,
  PublicStatement,
} from '../../src/shared/types/api';

const EVIDENCE_KINDS: readonly EvidenceKind[] = [
  'cat',
  'kopi',
  'night',
  'mod',
  'keycard',
];

const TWIST_DATES = [
  '2026-12-07', // mon_warmup
  '2026-12-01', // tue_fake_evidence
  '2026-12-02', // wed_accomplices
  '2026-12-03', // thu_normal
  '2026-12-04', // fri_normal
  '2026-12-05', // sat_time_attack
  '2026-12-06', // sun_cold_case
] as const;

const FORBIDDEN_SECRET_KEYS = new Set<string>([
  'truth',
  'isLie',
  'culprits',
  'culpritIds',
  'fake',
  'fakeEvidenceIds',
  'refutes',
  'keyEvidenceIds',
  'method',
  'unlockedByStmtId',
]);

function findForbiddenKeys(
  value: unknown,
  forbidden: ReadonlySet<string>,
  path = '$',
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      hits.push(...findForbiddenKeys(value[i], forbidden, `${path}[${i}]`));
    }
    return hits;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = `${path}.${key}`;
      if (forbidden.has(key)) {
        hits.push(nextPath);
      }
      hits.push(...findForbiddenKeys(child, forbidden, nextPath));
    }
  }
  return hits;
}

function assertNoSecretKeys(payload: unknown): void {
  // Round-trip through JSON.stringify/parse to test the exact serialized wire shape.
  const serialized: unknown = JSON.parse(JSON.stringify(payload));
  const leaks = findForbiddenKeys(serialized, FORBIDDEN_SECRET_KEYS);
  if (leaks.length > 0) {
    throw new Error(`Secret key leak detected at: ${leaks.join(', ')}`);
  }
}

describe('toPublicCase serializer + leak protection (A-06)', () => {
  it.each([
    ['2026-12-03', 'rail', 'rail_3'],
    ['2026-12-04', 'cinema', 'cinema_4'],
  ])('keeps the incident and alibis in the playable venue on %s', (date, venue, room) => {
    const daily = generateCase({ secret: 'mock-secret', subredditId: 't5_mock', subredditName: 'CaseClosedTest', date });
    const publicCase = toPublicCase(daily);

    expect(publicCase.venue).toBe(venue);
    expect(publicCase.theme.brief.key).toBe(`case.${venue}.theme.brief`);
    expect(publicCase.rooms.map(({ id }) => id)).toContain(room);
    expect(publicCase.rooms.every(({ id }) => id.startsWith(venue + '_'))).toBe(true);
    expect(daily.method.room).toBe(room);
    expect(publicCase.sceneObjects).toHaveLength(7);
    assertNoSecretKeys(publicCase);
  });

  it('rotates the scene without changing object IDs or revealing which objects are clues', () => {
    const options = {
      secret: 'mock-secret',
      subredditId: 't5_mock',
      subredditName: 'CaseClosedTest',
    };
    const radio = toPublicCase(generateCase({ ...options, date: '2026-12-01' }));
    const archive = toPublicCase(generateCase({ ...options, date: '2026-12-02' }));

    expect(radio.venue).toBe('radio');
    expect(archive.venue).toBe('archive');
    expect(archive.sceneObjects.map(({ id }) => id).sort()).toEqual(
      radio.sceneObjects.map(({ id }) => id).sort(),
    );
    for (const object of archive.sceneObjects) {
      expect(object.label.key).toMatch(/^case\.archive\.object\./);
      expect(object.foundEvidenceId).toBeNull();
    }
    assertNoSecretKeys(archive);
  });

  it('leak detector fails when any secret field is added (top-level or nested)', () => {
    for (const secretKey of FORBIDDEN_SECRET_KEYS) {
      expect(() => assertNoSecretKeys({ [secretKey]: 'leaked' })).toThrow(
        /Secret key leak detected/,
      );
      expect(() =>
        assertNoSecretKeys({
          nested: { items: [{ ok: true, [secretKey]: 123 }] },
        }),
      ).toThrow(/Secret key leak detected/);
    }
    // Sanity: i18n string values containing substrings should NOT false-positive.
    expect(() =>
      assertNoSecretKeys({
        text: { key: 'case.reveal.method.truth.fake', params: {} },
      }),
    ).not.toThrow();
  });

  it('never leaks secret keys across 500 generated cases spanning all 7 twists', () => {
    const twistsSeen = new Set<string>();

    for (let i = 0; i < 500; i++) {
      const date = TWIST_DATES[i % TWIST_DATES.length]!;
      const c = generateCase({
        secret: `a06-leak-seed-${i}`,
        subredditId: 't5_leaktest',
        subredditName: 'r/LeakTest',
        date,
      });
      twistsSeen.add(c.twist.id);

      // 1. Empty progress
      const pubEmpty: PublicCase = toPublicCase(c);
      assertNoSecretKeys(pubEmpty);
      expect(pubEmpty.sceneObjects).toHaveLength(7);
      for (const obj of pubEmpty.sceneObjects) {
        expect(obj.inspected).toBe(false);
        expect(obj.foundEvidenceId).toBeNull();
        expect('kind' in obj).toBe(false);
        expect('evidenceId' in obj).toBe(false);
      }
      expect('fakeEvidenceCount' in pubEmpty.twist).toBe(false);

      // 2. Full progress (all inspected, all asked, all key statements refuted)
      const fullProgress: CaseProgress = {
        inspectedObjectIds: c.sceneObjects.map((o) => o.id),
        askedSuspectIds: c.suspects.map((s) => s.id),
        refutedStatementIds: c.evidence
          .map((e) => e.refutes)
          .filter((id): id is string => typeof id === 'string'),
      };

      const pubFull: PublicCase = toPublicCase(c, fullProgress);
      const evFull: PublicEvidence[] = getPublicEvidenceForProgress(c, fullProgress);
      const stmtsFull: PublicStatement[] = getPublicStatementsForProgress(
        c,
        fullProgress,
      );

      assertNoSecretKeys(pubFull);
      assertNoSecretKeys(evFull);
      assertNoSecretKeys(stmtsFull);
      expect(evFull).toHaveLength(c.evidence.length);
    }

    expect(twistsSeen.size).toBe(7);
  });

  it('gates evidence by inspection and bonus statements by refutation', () => {
    const c = generateCase({
      secret: 'a06-gating-seed',
      subredditId: 't5_gate',
      subredditName: 'r/GateTest',
      date: '2026-12-01', // Tuesday: fake evidence present
    });

    const evObj = c.sceneObjects.find((o) => o.kind === 'evidence')!;
    const decoyObj = c.sceneObjects.find((o) => o.kind === 'decoy')!;
    const keyEv = c.evidence.find((e) => e.id === c.keyEvidenceIds[0])!;
    const refutedStmtId = keyEv.refutes!;
    const refutedStmt = c.statements.find((s) => s.id === refutedStmtId)!;
    const bonusStmt = c.statements.find(
      (s) => s.isBonus && s.unlockedByStmtId === refutedStmtId,
    )!;
    const culpritId = refutedStmt.by;

    // Nothing inspected or asked yet
    expect(getPublicEvidenceForProgress(c, {})).toEqual([]);
    expect(getPublicStatementsForProgress(c, {})).toEqual([]);

    // Inspect 1 evidence object + 1 decoy object, ask culprit, 0 refutes
    const partialProgress: CaseProgress = {
      inspectedObjectIds: [evObj.id, decoyObj.id],
      askedSuspectIds: [culpritId],
      refutedStatementIds: [],
    };
    const pubPartial: PublicCase = toPublicCase(c, partialProgress);
    const pubEvObj = pubPartial.sceneObjects.find((o) => o.id === evObj.id)!;
    const pubDecoyObj = pubPartial.sceneObjects.find((o) => o.id === decoyObj.id)!;
    expect(pubEvObj.inspected).toBe(true);
    expect(pubEvObj.foundEvidenceId).toBe(evObj.evidenceId);
    expect(pubDecoyObj.inspected).toBe(true);
    expect(pubDecoyObj.foundEvidenceId).toBeNull();

    // Uninspected evidence objects still hide foundEvidenceId
    for (const o of pubPartial.sceneObjects) {
      if (o.id !== evObj.id && o.id !== decoyObj.id) {
        expect(o.inspected).toBe(false);
        expect(o.foundEvidenceId).toBeNull();
      }
    }

    const foundEv = getPublicEvidenceForProgress(c, partialProgress);
    expect(foundEv).toHaveLength(1);
    expect(foundEv[0]!.id).toBe(evObj.evidenceId);
    expect(foundEv[0]!.objectId).toBe(evObj.id);

    // Bonus statement MUST NOT appear before refutation
    const stmtsBefore = getPublicStatementsForProgress(c, partialProgress);
    expect(stmtsBefore).toHaveLength(2);
    expect(stmtsBefore.every((s) => !s.isBonus)).toBe(true);
    expect(stmtsBefore.some((s) => s.id === bonusStmt.id)).toBe(false);
    expect(getPublicStatementsForSuspect(c, culpritId, [])).toHaveLength(2);

    // After refuting refutedStmtId, the linked bonus statement unlocks
    const afterRefute: CaseProgress = {
      ...partialProgress,
      refutedStatementIds: [refutedStmtId],
    };
    const stmtsAfter = getPublicStatementsForProgress(c, afterRefute);
    expect(stmtsAfter.some((s) => s.id === bonusStmt.id && s.isBonus)).toBe(true);
    expect(
      stmtsAfter.find((s) => s.id === refutedStmtId)?.refuted,
    ).toBe(true);
    expect(
      getPublicStatementsForSuspect(c, culpritId, [refutedStmtId]).some(
        (s) => s.id === bonusStmt.id,
      ),
    ).toBe(true);
  });

  it('buildCaseReveal produces a valid CaseReveal across all 7 twists', () => {
    for (const date of TWIST_DATES) {
      const c = generateCase({
        secret: 'a06-reveal-seed',
        subredditId: 't5_reveal',
        subredditName: 'r/RevealTest',
        date,
      });

      const reveal: CaseReveal = buildCaseReveal(c);
      expect(reveal.culpritIds).toEqual(c.culprits);
      expect(reveal.method).toEqual(c.method);
      expect(reveal.keyEvidenceIds).toEqual(c.keyEvidenceIds);
      expect(reveal.fakeEvidenceIds).toEqual(
        c.evidence.filter((e) => e.fake === true).map((e) => e.id),
      );
      expect(reveal.fakeEvidenceIds).toHaveLength(c.twist.fakeEvidenceCount);
      expect(reveal.explanations.length).toBeGreaterThanOrEqual(2);
      expect(reveal.clueLinks?.length).toBeGreaterThan(0);
      for (const link of reveal.clueLinks ?? []) {
        const evidence = c.evidence.find(item => item.nameKey === link.evidence.key && c.keyEvidenceIds.includes(item.id));
        const claim = c.statements.find(item => item.id === evidence?.refutes);
        expect(link.suspectId).toBe(claim?.by);
        expect(link.testimony.key).toBe(claim?.textKey);
      }
      for (const exp of reveal.explanations) {
        expect(exp.key.startsWith('case.reveal.')).toBe(true);
      }
    }
  });

  it('keeps initial scene object (id, objectId) multiset identical and naming neutral across 500 cases per twist', () => {
    for (const date of TWIST_DATES) {
      let expectedMultiset: string | null = null;
      const seenOrders = new Set<string>();
      const seenAsEvidence = new Set<string>();
      const seenAsDecoy = new Set<string>();

      for (let i = 0; i < 500; i++) {
        const c = generateCase({
          secret: `a06-neutral-seed-${i}`,
          subredditId: 't5_neutral',
          subredditName: 'r/NeutralTest',
          date,
        });
        const pub: PublicCase = toPublicCase(c);
        expect(pub.sceneObjects).toHaveLength(7);

        const multiset = pub.sceneObjects
          .map((o) => `${o.id}|${o.objectId}`)
          .sort()
          .join(',');
        if (expectedMultiset === null) {
          expectedMultiset = multiset;
        } else {
          expect(multiset).toBe(expectedMultiset);
        }

        seenOrders.add(pub.sceneObjects.map((o) => o.id).join(','));

        for (const obj of c.sceneObjects) {
          if (obj.kind === 'evidence') {
            seenAsEvidence.add(obj.objectId);
          } else {
            seenAsDecoy.add(obj.objectId);
          }
          // Neither id nor objectId should equal or contain an EvidenceKind
          // (ensuring naming cannot correlate with evidence).
          const idLower = obj.id.toLowerCase();
          const objectIdLower = obj.objectId.toLowerCase();
          for (const kind of EVIDENCE_KINDS) {
            expect(idLower.includes(kind)).toBe(false);
            expect(objectIdLower.includes(kind)).toBe(false);
          }
        }
      }

      // Display order is shuffled by the case rng, not fixed.
      expect(seenOrders.size).toBeGreaterThan(10);
      // Every evidence-bearing objectId also appears empty/decoy in other cases.
      for (const objectId of seenAsEvidence) {
        expect(seenAsDecoy.has(objectId)).toBe(true);
      }
    }
  }, 30_000);
});
