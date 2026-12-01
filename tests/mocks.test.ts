import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildAllMocks,
  MOCK_FILE_NAMES,
  serializeMockJson,
} from '../scripts/mocks';

const MOCKS_DIR = resolve(process.cwd(), 'src/shared/mocks');

describe('generated API mocks (A-05)', () => {
  it('committed src/shared/mocks/*.json byte-match a fresh deterministic generation', () => {
    const fresh = buildAllMocks();

    for (const fileName of MOCK_FILE_NAMES) {
      const committed = readFileSync(resolve(MOCKS_DIR, fileName), 'utf8').replace(
        /\r\n/g,
        '\n',
      );
      const expected = serializeMockJson(fresh[fileName]);
      expect(committed, `Mock file out of date: ${fileName}`).toBe(expected);
      expect(committed.endsWith('\n')).toBe(true);
    }
  });

  it('Tuesday init has fake evidence twist and Wednesday init has 2 culprits', () => {
    const fresh = buildAllMocks();

    expect(fresh['init.json'].case.twist.id).toBe('tue_fake_evidence');
    expect(fresh['init.json'].case.twist.culpritCount).toBe(1);

    expect(fresh['init.wed.json'].case.twist.id).toBe('wed_accomplices');
    expect(fresh['init.wed.json'].case.twist.culpritCount).toBe(2);

    // Reveal in accuse mocks reflects the real Tuesday case's fake evidence
    expect(fresh['accuse.perfect.json'].result!.reveal.fakeEvidenceIds).toHaveLength(
      1,
    );
  });

  it('score fields strictly follow PRD 2.4 formula', () => {
    const fresh = buildAllMocks();

    // accuse.correct: 1 wrong accuse (-250), 1 correct refute (+100), 95s -> timeBonus 110 => 960
    const correctRes = fresh['accuse.correct.json'].result!;
    expect(correctRes.outcome).toBe('CASE_CLOSED');
    expect(correctRes.scoreBreakdown.base).toBe(1000);
    expect(correctRes.scoreBreakdown.wrongAccusationPenalty).toBe(-250);
    expect(correctRes.scoreBreakdown.correctRefuteBonus).toBe(100);
    expect(correctRes.scoreBreakdown.wrongRefutePenalty).toBe(0);
    expect(correctRes.scoreBreakdown.perfectBonus).toBe(0);
    expect(correctRes.scoreBreakdown.timeBonus).toBe(110);
    expect(correctRes.score).toBe(960);

    // accuse.perfect: 0 wrong, 1 correct refute (+100), PERFECT (+300), 70s -> timeBonus 160 => 1560
    const perfectRes = fresh['accuse.perfect.json'].result!;
    expect(perfectRes.outcome).toBe('PERFECT');
    expect(perfectRes.scoreBreakdown.perfectBonus).toBe(300);
    expect(perfectRes.scoreBreakdown.timeBonus).toBe(160);
    expect(perfectRes.score).toBe(1560);

    // accuse.failed: 3rd wrong -> COLD_CASE, score = 0
    const failedRes = fresh['accuse.failed.json'].result!;
    expect(failedRes.outcome).toBe('COLD_CASE');
    expect(fresh['accuse.failed.json'].triesLeft).toBe(0);
    expect(failedRes.score).toBe(0);
    expect(failedRes.scoreBreakdown.base).toBe(0);
    expect(failedRes.scoreBreakdown.timeBonus).toBe(0);
    expect(failedRes.rankInSub).toBeNull();
  });
});
