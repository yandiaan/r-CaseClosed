import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApiApp } from '../../src/server/api/app';
import { generateCase } from '../../src/server/core/caseGenerator';
import type { RequestContext } from '../../src/server/devvit/context';
import { type Clock } from '../../src/server/storage/clock';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';

const MOCKS_DIR = resolve(process.cwd(), 'src/shared/mocks');

// Exact mock inputs from scripts/mocks.ts
const MOCK_SECRET = 'mock-secret';
const MOCK_CTX: RequestContext = {
  userId: 't2_mock_user',
  username: 'detective_mock',
  subredditId: 't5_mock',
  subredditName: 'CaseClosedTest',
};
const TUESDAY_DATE = '2026-12-01';
const WEDNESDAY_DATE = '2026-12-02';
const TUESDAY_START_MS = Date.UTC(2026, 11, 1, 8, 0, 0);
const WEDNESDAY_START_MS = Date.UTC(2026, 11, 2, 8, 0, 0);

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
  const serialized: unknown = JSON.parse(JSON.stringify(payload));
  const leaks = findForbiddenKeys(serialized, FORBIDDEN_SECRET_KEYS);
  if (leaks.length > 0) {
    throw new Error(`Secret key leak detected at: ${leaks.join(', ')}`);
  }
}

/**
 * Recursively extract the structural key shape of a JSON value so we can verify
 * live API responses match the committed mock contracts (ignoring dynamic values
 * like timestamps, counts, or user stats).
 */
function extractShape(value: unknown): unknown {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return [];
    }
    // Check element shapes (unique structural signatures)
    return [extractShape(value[0])];
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const child = (value as Record<string, unknown>)[key];
      // For LocText.params, treat as map of primitive values rather than exact param names
      if (key === 'params' && child !== null && typeof child === 'object' && !Array.isArray(child)) {
        out[key] = 'record';
      } else {
        out[key] = extractShape(child);
      }
    }
    return out;
  }
  return typeof value;
}

function loadMock(fileName: string): unknown {
  return JSON.parse(readFileSync(resolve(MOCKS_DIR, fileName), 'utf8'));
}

function postJson(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('API response security & mock contract conformance (A-07..A-10)', () => {
  it('never leaks secret Case keys in any pre-reveal API response', async () => {
    let nowMs = TUESDAY_START_MS;
    const clock: Clock = { now: () => nowMs };
    const redis = createMemoryRedis({ clock });
    const app = createApiApp({
      redis,
      clock,
      getContext: () => MOCK_CTX,
      getSecret: async () => MOCK_SECRET,
    });
    const truth = generateCase({
      secret: MOCK_SECRET,
      subredditId: MOCK_CTX.subredditId,
      subredditName: MOCK_CTX.subredditName,
      date: TUESDAY_DATE,
    });

    // 1. Fresh /api/init
    const initRes = await app.request('/api/init');
    expect(initRes.status).toBe(200);
    assertNoSecretKeys(await initRes.json());

    // 2. Inspect all 7 hotspots (both evidence and decoys)
    for (const obj of truth.sceneObjects) {
      const res = await app.request(postJson('/api/inspect', { objectId: obj.id }));
      expect(res.status).toBe(200);
      assertNoSecretKeys(await res.json());
    }

    nowMs += 1000;

    // 3. Ask all suspects
    for (const suspect of truth.suspects) {
      const res = await app.request(postJson('/api/ask', { suspectId: suspect.id }));
      expect(res.status).toBe(200);
      assertNoSecretKeys(await res.json());
    }

    // 4. Correct refute + wrong refute
    const keyEv = truth.evidence.find((e) => e.id === truth.keyEvidenceIds[0])!;
    const correctRefuteRes = await app.request(
      postJson('/api/refute', {
        statementId: keyEv.refutes!,
        evidenceId: keyEv.id,
      }),
    );
    expect(correctRefuteRes.status).toBe(200);
    assertNoSecretKeys(await correctRefuteRes.json());

    const otherStmt = truth.statements.find(
      (s) => !s.isBonus && s.id !== keyEv.refutes,
    )!;
    const wrongRefuteRes = await app.request(
      postJson('/api/refute', {
        statementId: otherStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(wrongRefuteRes.status).toBe(200);
    assertNoSecretKeys(await wrongRefuteRes.json());

    nowMs += 1000;

    // 5. Resumed /api/init (still unfinished, 0 wrong accusations)
    const resumedInitRes = await app.request('/api/init');
    expect(resumedInitRes.status).toBe(200);
    assertNoSecretKeys(await resumedInitRes.json());

    // 6. Wrong accusation (not yet final -> result is null, no secret keys)
    const innocentId = truth.suspects.find(
      (s) => !truth.culprits.includes(s.id),
    )!.id;
    const wrongAccuseRes = await app.request(
      postJson('/api/accuse', {
        culpritIds: [innocentId],
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(wrongAccuseRes.status).toBe(200);
    assertNoSecretKeys(await wrongAccuseRes.json());
  });

  it('matches the key structure of all committed mock files in src/shared/mocks/', async () => {
    const tueTruth = generateCase({
      secret: MOCK_SECRET,
      subredditId: MOCK_CTX.subredditId,
      subredditName: MOCK_CTX.subredditName,
      date: TUESDAY_DATE,
    });

    const evSceneObj = tueTruth.sceneObjects.find(
      (o) => o.kind === 'evidence' && o.evidenceId !== undefined,
    )!;
    const decoySceneObj = tueTruth.sceneObjects.find((o) => o.kind === 'decoy')!;
    const culpritId = tueTruth.culprits[0]!;
    const keyEv = tueTruth.evidence.find(
      (e) => e.id === tueTruth.keyEvidenceIds[0],
    )!;
    const keyEvSceneObj = tueTruth.sceneObjects.find(
      (o) => o.kind === 'evidence' && o.evidenceId === keyEv.id,
    )!;
    const refutedStmt = tueTruth.statements.find((s) => s.id === keyEv.refutes)!;
    const otherStmt = tueTruth.statements.find(
      (s) => s.by === refutedStmt.by && !s.isBonus && s.id !== refutedStmt.id,
    )!;
    const innocents = tueTruth.suspects
      .map((s) => s.id)
      .filter((id) => !tueTruth.culprits.includes(id));

    const makeApp = (startMs: number) => {
      let nowMs = startMs;
      const clock: Clock = { now: () => nowMs };
      const redis = createMemoryRedis({ clock });
      const app = createApiApp({
        redis,
        clock,
        getContext: () => MOCK_CTX,
        getPostId: () => 't3_mockpost1',
        reddit: {
          async submitComment() {
            return {
              id: 't1_mockcomment1',
              url: 'https://www.reddit.com/r/CaseClosedTest/comments/mockpost1/case_1/mockcomment1/',
            };
          },
          async setUserFlair() {},
          async removeUserFlair() {},
        },
        getSecret: async () => MOCK_SECRET,
      });
      return {
        app,
        advanceSec: (s: number) => {
          nowMs += s * 1000;
        },
      };
    };

    // --- Flow 1: Tuesday init, inspect (evidence & decoy), ask, refute (correct & wrong), error, accuse.wrong, accuse.correct ---
    const flow1 = makeApp(TUESDAY_START_MS);

    const initTue = await (await flow1.app.request('/api/init')).json();
    expect(extractShape(initTue)).toEqual(extractShape(loadMock('init.json')));

    const inspectEv = await (
      await flow1.app.request(postJson('/api/inspect', { objectId: evSceneObj.id }))
    ).json();
    expect(extractShape(inspectEv)).toEqual(
      extractShape(loadMock('inspect.evidence.json')),
    );

    const inspectDecoy = await (
      await flow1.app.request(
        postJson('/api/inspect', { objectId: decoySceneObj.id }),
      )
    ).json();
    expect(extractShape(inspectDecoy)).toEqual(
      extractShape(loadMock('inspect.decoy.json')),
    );

    if (keyEvSceneObj.id !== evSceneObj.id) {
      await flow1.app.request(
        postJson('/api/inspect', { objectId: keyEvSceneObj.id }),
      );
    }

    const askResp = await (
      await flow1.app.request(postJson('/api/ask', { suspectId: culpritId }))
    ).json();
    expect(extractShape(askResp)).toEqual(extractShape(loadMock('ask.json')));

    if (refutedStmt.by !== culpritId) {
      await flow1.app.request(
        postJson('/api/ask', { suspectId: refutedStmt.by }),
      );
    }

    const refuteCorrect = await (
      await flow1.app.request(
        postJson('/api/refute', {
          statementId: refutedStmt.id,
          evidenceId: keyEv.id,
        }),
      )
    ).json();
    expect(extractShape(refuteCorrect)).toEqual(
      extractShape(loadMock('refute.correct.json')),
    );

    const refuteWrong1 = await (
      await flow1.app.request(
        postJson('/api/refute', {
          statementId: otherStmt.id,
          evidenceId: keyEv.id,
        }),
      )
    ).json();
    expect(extractShape(refuteWrong1)).toEqual(
      extractShape(loadMock('refute.wrong.json')),
    );

    // Exhaust remaining credibility -> NO_CREDIBILITY error shape
    flow1.advanceSec(1);
    await flow1.app.request(
      postJson('/api/refute', {
        statementId: otherStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    await flow1.app.request(
      postJson('/api/refute', {
        statementId: otherStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    const noCredRes = await flow1.app.request(
      postJson('/api/refute', {
        statementId: otherStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(noCredRes.status).toBe(423);
    const noCredBody = await noCredRes.json();
    expect(extractShape(noCredBody)).toEqual(extractShape(loadMock('error.json')));

    const accuseWrong = await (
      await flow1.app.request(
        postJson('/api/accuse', {
          culpritIds: [innocents[0]!],
          method: null,
          keyEvidenceId: null,
        }),
      )
    ).json();
    expect(extractShape(accuseWrong)).toEqual(
      extractShape(loadMock('accuse.wrong.json')),
    );

    flow1.advanceSec(94);
    const accuseCorrect = await (
      await flow1.app.request(
        postJson('/api/accuse', {
          culpritIds: tueTruth.culprits,
          method: null,
          keyEvidenceId: null,
        }),
      )
    ).json();
    // Note: rankInSub is null until A-19 leaderboard is wired (mock has number 14);
    // compare full structure with rankInSub normalized.
    const normalizeRankInSub = (shape: unknown): unknown => {
      const cloned = structuredClone(shape) as Record<string, unknown>;
      if (cloned.result && typeof cloned.result === 'object') {
        (cloned.result as Record<string, unknown>).rankInSub = 'number|null';
      }
      return cloned;
    };
    expect(normalizeRankInSub(extractShape(accuseCorrect))).toEqual(
      normalizeRankInSub(extractShape(loadMock('accuse.correct.json'))),
    );

    const settingsResp = await (
      await flow1.app.request(
        postJson('/api/settings', { lang: 'id', flairOptIn: true }),
      )
    ).json();
    expect(extractShape(settingsResp)).toEqual(
      extractShape(loadMock('settings.json')),
    );

    const shareResp = await (
      await flow1.app.request(postJson('/api/share', {}))
    ).json();
    expect(extractShape(shareResp)).toEqual(
      extractShape(loadMock('share.json')),
    );

    const leaderboardResp = await (
      await flow1.app.request('/api/leaderboard?scope=day')
    ).json();
    expect(extractShape(leaderboardResp)).toEqual(
      extractShape(loadMock('leaderboard.json')),
    );

    // --- Flow 2: accuse.perfect ---
    const flow2 = makeApp(TUESDAY_START_MS);
    await flow2.app.request('/api/init');
    const unfoundKeyRes = await flow2.app.request(
      postJson('/api/accuse', {
        culpritIds: tueTruth.culprits,
        method: tueTruth.method,
        keyEvidenceId: keyEv.id,
      }),
    );
    expect(unfoundKeyRes.ok).toBe(false);
    expect(await unfoundKeyRes.json()).toMatchObject({
      v: 1,
      error: { code: 'INVALID_ACTION_ORDER' },
    });
    await flow2.app.request(
      postJson('/api/inspect', { objectId: keyEvSceneObj.id }),
    );
    flow2.advanceSec(70);
    const accusePerfect = await (
      await flow2.app.request(
        postJson('/api/accuse', {
          culpritIds: tueTruth.culprits,
          method: tueTruth.method,
          keyEvidenceId: keyEv.id,
        }),
      )
    ).json();
    expect(normalizeRankInSub(extractShape(accusePerfect))).toEqual(
      normalizeRankInSub(extractShape(loadMock('accuse.perfect.json'))),
    );

    // --- Flow 3: accuse.failed (3 wrong -> COLD_CASE) ---
    const flow3 = makeApp(TUESDAY_START_MS);
    await flow3.app.request('/api/init');
    await flow3.app.request(
      postJson('/api/accuse', {
        culpritIds: [innocents[0]!],
        method: null,
        keyEvidenceId: null,
      }),
    );
    await flow3.app.request(
      postJson('/api/accuse', {
        culpritIds: [innocents[1]!],
        method: null,
        keyEvidenceId: null,
      }),
    );
    flow3.advanceSec(180);
    const accuseFailed = await (
      await flow3.app.request(
        postJson('/api/accuse', {
          culpritIds: [innocents[2]!],
          method: null,
          keyEvidenceId: null,
        }),
      )
    ).json();
    expect(extractShape(accuseFailed)).toEqual(
      extractShape(loadMock('accuse.failed.json')),
    );

    // --- Flow 4: Wednesday init ---
    const flow4 = makeApp(WEDNESDAY_START_MS);
    const initWed = await (await flow4.app.request('/api/init')).json();
    expect(extractShape(initWed)).toEqual(
      extractShape(loadMock('init.wed.json')),
    );
    expect((initWed as { case: { date: string } }).case.date).toBe(
      WEDNESDAY_DATE,
    );
  });
});
