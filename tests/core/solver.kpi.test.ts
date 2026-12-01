import { performance } from 'node:perf_hooks';
import { afterAll, describe, expect, it } from 'vitest';
import { generateCase } from '../../src/server/core/caseGenerator';
import { countDistinctOutcomes, solveCase } from '../../src/server/core/solver';
import type { Evidence, SuspectTruth, TwistId } from '../../src/server/core/types';

const SEEDS_PER_TWIST = 10_000;
const MS_PER_DAY = 86_400_000;
const P99_BUDGET_MS = 200;

interface TwistSpec {
  twistId: TwistId;
  anchorDate: string; // YYYY-MM-DD UTC matching that weekday
}

const MVP_TWISTS: readonly TwistSpec[] = [
  { twistId: 'mon_warmup', anchorDate: '2026-12-07' },
  { twistId: 'tue_fake_evidence', anchorDate: '2026-12-01' },
  { twistId: 'wed_accomplices', anchorDate: '2026-12-02' },
  { twistId: 'sat_time_attack', anchorDate: '2026-12-05' },
  { twistId: 'sun_cold_case', anchorDate: '2026-12-06' },
];

interface TwistSummary {
  twistId: TwistId;
  seeds: number;
  uniquePct: number;
  p50Ms: number;
  p99Ms: number;
  maxMs: number;
}

const summaries: TwistSummary[] = [];

function weekdayDateAtOffset(anchorDate: string, weeksOffset: number): string {
  const [y, m, d] = anchorDate.split('-').map(Number);
  const utcMs = Date.UTC(y!, m! - 1, d!) + weeksOffset * 7 * MS_PER_DAY;
  return new Date(utcMs).toISOString().slice(0, 10);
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

describe('solver KPI K1 (10,000 seeds x 5 MVP twists)', () => {
  it('is deterministic on sampled inputs across twists', () => {
    for (const { twistId, anchorDate } of MVP_TWISTS) {
      for (let sample = 0; sample < 5; sample++) {
        const input = {
          secret: `det-kpi-${twistId}-${sample}`,
          subredditId: `t5_det_${sample}`,
          subredditName: `r/Det${sample}`,
          date: weekdayDateAtOffset(anchorDate, sample),
        };
        const first = generateCase(input);
        const second = generateCase(input);
        expect(first).toEqual(second);
        expect(JSON.stringify(first)).toBe(JSON.stringify(second));
      }
    }
  }, 15_000);

  it.each(MVP_TWISTS)(
    'achieves 100% unique solutions and p99 <= 200ms over 10,000 seeds for $twistId',
    async ({ twistId, anchorDate }) => {
      const timings = new Float64Array(SEEDS_PER_TWIST);
      let uniqueSolutionCount = 0;
      let decoyPassCount = 0;
      let keyEvidencePassCount = 0;

      for (let i = 0; i < SEEDS_PER_TWIST; i++) {
        // Yield periodically outside timing so Vitest worker RPC heartbeats stay responsive.
        if (i > 0 && i % 1000 === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        const date = weekdayDateAtOffset(anchorDate, i % 52);
        const input = {
          secret: `kpi-${twistId}-${i}`,
          subredditId: `t5_sub_${i % 250}`,
          subredditName: `r/Sub${i % 250}`,
          date,
        };

        const t0 = performance.now();
        const c = generateCase(input);
        const elapsed = performance.now() - t0;
        timings[i] = elapsed;

        if (c.twist.id !== twistId) {
          throw new Error(`Expected twist ${twistId} on ${date}, got ${c.twist.id}`);
        }

        // (1) solveCase yields exactly 1 distinct (culprits, method) matching c.culprits + c.method
        const initSols = solveCase(c, false);
        const fullSols = solveCase(c, true);
        if (
          initSols.length === 1 &&
          countDistinctOutcomes(initSols) === 1 &&
          fullSols.length === 1 &&
          countDistinctOutcomes(fullSols) === 1 &&
          initSols[0]!.culprits.join(',') === c.culprits.join(',') &&
          initSols[0]!.method.room === c.method.room &&
          initSols[0]!.method.slot === c.method.slot
        ) {
          uniqueSolutionCount++;
        }

        // (2) >= 1 decoy suspect matches >= 2 real evidence
        const realEvidence = c.evidence.filter((ev) => !ev.fake);
        const matchingDecoys = c.suspects.filter(
          (s) =>
            !c.culprits.includes(s.id) &&
            realEvidence.filter((ev) => evidenceMatchesSuspect(ev, c.truth[s.id]!))
              .length >= 2,
        );
        if (matchingDecoys.length >= 1) {
          decoyPassCount++;
        }

        // (3) every key evidence refutes >= 1 statement
        const stmtById = new Map(c.statements.map((st) => [st.id, st]));
        const evById = new Map(c.evidence.map((ev) => [ev.id, ev]));
        const keyValid =
          c.keyEvidenceIds.length >= 1 &&
          c.keyEvidenceIds.every((kId) => {
            const ev = evById.get(kId);
            if (!ev || ev.fake || !ev.refutes) return false;
            const refuted = stmtById.get(ev.refutes);
            return refuted !== undefined && refuted.isLie;
          });
        if (keyValid) {
          keyEvidencePassCount++;
        }
      }

      timings.sort();
      const p50Ms = timings[Math.floor(SEEDS_PER_TWIST * 0.5)]!;
      const p99Ms = timings[Math.floor(SEEDS_PER_TWIST * 0.99)]!;
      const maxMs = timings[SEEDS_PER_TWIST - 1]!;
      const uniquePct = (uniqueSolutionCount / SEEDS_PER_TWIST) * 100;

      summaries.push({
        twistId,
        seeds: SEEDS_PER_TWIST,
        uniquePct,
        p50Ms,
        p99Ms,
        maxMs,
      });

      expect(uniqueSolutionCount).toBe(SEEDS_PER_TWIST);
      expect(decoyPassCount).toBe(SEEDS_PER_TWIST);
      expect(keyEvidencePassCount).toBe(SEEDS_PER_TWIST);
      expect(p99Ms).toBeLessThanOrEqual(P99_BUDGET_MS);
    },
    60_000,
  );

  afterAll(() => {
    console.log('\n=== KPI K1 Summary (10,000 seeds per MVP twist) ===');
    console.log('Twist               | Seeds  | Unique % | p50 (ms) | p99 (ms) | max (ms)');
    console.log('--------------------+--------+----------+----------+----------+---------');
    for (const s of summaries) {
      console.log(
        `${s.twistId.padEnd(19)} | ${String(s.seeds).padStart(6)} | ${s.uniquePct.toFixed(2).padStart(7)}% | ${s.p50Ms.toFixed(3).padStart(8)} | ${s.p99Ms.toFixed(3).padStart(8)} | ${s.maxMs.toFixed(3).padStart(7)}`,
      );
    }
  });
});
