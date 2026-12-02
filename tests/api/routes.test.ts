import { describe, expect, it } from 'vitest';
import { createApiApp } from '../../src/server/api/app';
import { generateCase } from '../../src/server/core/caseGenerator';
import {
  UnauthenticatedError,
  type RequestContext,
} from '../../src/server/devvit/context';
import type { Clock } from '../../src/server/storage/clock';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import type {
  AccuseResponse,
  ApiErrorResponse,
  AskResponse,
  InitResponse,
  InspectResponse,
  RefuteResponse,
} from '../../src/shared/types/api';

const TEST_SECRET = 'api-routes-test-secret';
const TEST_CTX: RequestContext = {
  userId: 't2_detective_1',
  username: 'detective_test',
  subredditId: 't5_caseclosed',
  subredditName: 'CaseClosed',
};

function createMutableClock(initialMs: number): Clock & {
  set(ms: number): void;
  advanceSec(sec: number): void;
} {
  let current = initialMs;
  return {
    now: () => current,
    set(ms: number) {
      current = ms;
    },
    advanceSec(sec: number) {
      current += sec * 1000;
    },
  };
}

function postJson(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function createHarness(options?: {
  initialMs?: number;
  ctx?: RequestContext;
  getContext?: () => RequestContext | Promise<RequestContext>;
  secret?: string;
}) {
  const initialMs = options?.initialMs ?? Date.UTC(2026, 11, 1, 8, 0, 0); // 2026-12-01 (Tuesday)
  const clock = createMutableClock(initialMs);
  const redis = createMemoryRedis({ clock });
  const ctx = options?.ctx ?? TEST_CTX;
  const secret = options?.secret ?? TEST_SECRET;

  const app = createApiApp({
    redis,
    clock,
    getContext: options?.getContext ?? (() => ctx),
    getSecret: async () => secret,
  });

  const getTruthCase = (date: string) =>
    generateCase({
      secret,
      subredditId: ctx.subredditId,
      subredditName: ctx.subredditName,
      date,
    });

  return { app, redis, clock, ctx, getTruthCase };
}

describe('API routes (A-07..A-10)', () => {
  it('plays a full session to PERFECT and computes score strictly server-side', async () => {
    const { app, clock, getTruthCase } = createHarness();
    const truth = getTruthCase('2026-12-01');

    // 1. GET /api/init
    const initRes = await app.request('/api/init');
    expect(initRes.status).toBe(200);
    const initBody = (await initRes.json()) as InitResponse;
    expect(initBody.v).toBe(1);
    expect(initBody.user).toEqual({
      name: 'detective_test',
      snoovatarUrl: null,
      streak: 0,
      bestStreak: 0,
      solvedCount: 0,
      perfectCount: 0,
      rank: 'rookie',
      lang: 'en',
      flairOptIn: false,
      hasPlayedBefore: false,
    });
    expect(initBody.case.date).toBe('2026-12-01');
    expect(initBody.session.done).toBe(false);
    expect(initBody.session.result).toBeNull();
    expect(initBody.session.credibility).toBe(3);
    expect(initBody.session.triesLeft).toBe(3);

    // 2. POST /api/inspect on a decoy and on the key evidence hotspot
    const decoyObj = truth.sceneObjects.find((o) => o.kind === 'decoy')!;
    const keyEvId = truth.keyEvidenceIds[0]!;
    const keyEv = truth.evidence.find((e) => e.id === keyEvId)!;
    const keyEvObj = truth.sceneObjects.find(
      (o) => o.kind === 'evidence' && o.evidenceId === keyEv.id,
    )!;

    clock.advanceSec(10);
    const decoyRes = await app.request(
      postJson('/api/inspect', { objectId: decoyObj.id }),
    );
    expect(decoyRes.status).toBe(200);
    const decoyBody = (await decoyRes.json()) as InspectResponse;
    expect(decoyBody.v).toBe(1);
    expect(decoyBody.objectId).toBe(decoyObj.id);
    expect(decoyBody.alreadyInspected).toBe(false);
    expect(decoyBody.evidence).toBeNull();

    clock.advanceSec(10);
    const evRes = await app.request(
      postJson('/api/inspect', { objectId: keyEvObj.id }),
    );
    expect(evRes.status).toBe(200);
    const evBody = (await evRes.json()) as InspectResponse;
    expect(evBody.v).toBe(1);
    expect(evBody.objectId).toBe(keyEvObj.id);
    expect(evBody.alreadyInspected).toBe(false);
    expect(evBody.evidence?.id).toBe(keyEv.id);

    // Re-inspecting same object sets alreadyInspected: true
    const repeatRes = await app.request(
      postJson('/api/inspect', { objectId: keyEvObj.id }),
    );
    expect(repeatRes.status).toBe(200);
    const repeatBody = (await repeatRes.json()) as InspectResponse;
    expect(repeatBody.alreadyInspected).toBe(true);

    // 3. POST /api/ask on the suspect whose lie is refuted by keyEv
    const refutedStmtId = keyEv.refutes!;
    const refutedStmt = truth.statements.find((s) => s.id === refutedStmtId)!;
    clock.advanceSec(15);
    const askRes = await app.request(
      postJson('/api/ask', { suspectId: refutedStmt.by }),
    );
    expect(askRes.status).toBe(200);
    const askBody = (await askRes.json()) as AskResponse;
    expect(askBody.v).toBe(1);
    expect(askBody.suspectId).toBe(refutedStmt.by);
    expect(askBody.statements).toHaveLength(2);

    // 4. POST /api/refute (correct -> unlocks bonus statement)
    clock.advanceSec(15);
    const refuteRes = await app.request(
      postJson('/api/refute', {
        statementId: refutedStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(refuteRes.status).toBe(200);
    const refuteBody = (await refuteRes.json()) as RefuteResponse;
    expect(refuteBody.v).toBe(1);
    expect(refuteBody.correct).toBe(true);
    expect(refuteBody.credibility).toBe(3);
    expect(refuteBody.newStatement?.isBonus).toBe(true);

    // 5. POST /api/accuse with culpritIds + method + keyEvidenceId -> PERFECT
    // Total elapsed = 10 + 10 + 15 + 15 + 20 = 70s
    // Expected score: base(1000) + correctRefute(100) + perfect(300) + timeBonus(300 - 140 = 160) = 1560
    clock.advanceSec(20);
    const accuseRes = await app.request(
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: truth.method,
        keyEvidenceId: keyEv.id,
      }),
    );
    expect(accuseRes.status).toBe(200);
    const accuseBody = (await accuseRes.json()) as AccuseResponse;
    expect(accuseBody.v).toBe(1);
    expect(accuseBody.correct).toBe(true);
    expect(accuseBody.perfect).toBe(true);
    expect(accuseBody.triesLeft).toBe(3);
    expect(accuseBody.result).not.toBeNull();
    expect(accuseBody.result?.outcome).toBe('PERFECT');
    expect(accuseBody.result?.elapsedSec).toBe(70);
    expect(accuseBody.result?.flaggedFast).toBe(false);
    expect(accuseBody.result?.score).toBe(1560);
    expect(accuseBody.result?.reveal.culpritIds).toEqual(truth.culprits);
    expect(accuseBody.result?.reveal.method).toEqual(truth.method);
  });

  it('ends in COLD_CASE with score 0 after 3 wrong accusations', async () => {
    const { app, clock, getTruthCase } = createHarness();
    const truth = getTruthCase('2026-12-01');
    const innocents = truth.suspects
      .map((s) => s.id)
      .filter((id) => !truth.culprits.includes(id));
    expect(innocents.length).toBeGreaterThanOrEqual(3);

    await app.request('/api/init');

    clock.advanceSec(20);
    const first = (await (
      await app.request(
        postJson('/api/accuse', {
          culpritIds: [innocents[0]!],
          method: null,
          keyEvidenceId: null,
        }),
      )
    ).json()) as AccuseResponse;
    expect(first.correct).toBe(false);
    expect(first.triesLeft).toBe(2);
    expect(first.result).toBeNull();

    clock.advanceSec(20);
    const second = (await (
      await app.request(
        postJson('/api/accuse', {
          culpritIds: [innocents[1]!],
          method: null,
          keyEvidenceId: null,
        }),
      )
    ).json()) as AccuseResponse;
    expect(second.correct).toBe(false);
    expect(second.triesLeft).toBe(1);
    expect(second.result).toBeNull();

    clock.advanceSec(20);
    const thirdRes = await app.request(
      postJson('/api/accuse', {
        culpritIds: [innocents[2]!],
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(thirdRes.status).toBe(200);
    const third = (await thirdRes.json()) as AccuseResponse;
    expect(third.v).toBe(1);
    expect(third.correct).toBe(false);
    expect(third.perfect).toBe(false);
    expect(third.triesLeft).toBe(0);
    expect(third.result).not.toBeNull();
    expect(third.result?.outcome).toBe('COLD_CASE');
    expect(third.result?.score).toBe(0);
    expect(third.result?.scoreBreakdown.base).toBe(0);
    expect(third.result?.scoreBreakdown.wrongAccusations).toBe(3);
    expect(third.result?.reveal.culpritIds).toEqual(truth.culprits);
  });

  it('resumes progress on refresh (GET /api/init does not reset session)', async () => {
    const { app, clock, getTruthCase } = createHarness();
    const truth = getTruthCase('2026-12-01');
    const evObj = truth.sceneObjects.find((o) => o.kind === 'evidence')!;
    const suspect = truth.suspects[0]!;

    const firstInit = (await (await app.request('/api/init')).json()) as InitResponse;
    const startedAt = firstInit.session.startedAt;

    clock.advanceSec(25);
    await app.request(postJson('/api/inspect', { objectId: evObj.id }));
    await app.request(postJson('/api/ask', { suspectId: suspect.id }));

    clock.advanceSec(15);
    const resumedRes = await app.request('/api/init');
    expect(resumedRes.status).toBe(200);
    const resumed = (await resumedRes.json()) as InitResponse;

    expect(resumed.session.startedAt).toBe(startedAt);
    expect(resumed.session.elapsedSec).toBe(40);
    expect(resumed.session.inspectedObjectIds).toEqual([evObj.id]);
    expect(resumed.session.evidence).toHaveLength(1);
    expect(resumed.session.askedSuspectIds).toEqual([suspect.id]);
    expect(resumed.session.statements).toHaveLength(2);

    const pubObj = resumed.case.sceneObjects.find((o) => o.id === evObj.id)!;
    expect(pubObj.inspected).toBe(true);
    expect(pubObj.foundEvidenceId).toBe(evObj.evidenceId);
  });

  it('returns saved result on second init after done and rejects further actions', async () => {
    const { app, clock, getTruthCase } = createHarness();
    const truth = getTruthCase('2026-12-01');

    await app.request('/api/init');
    clock.advanceSec(30);
    const accuseBody = (await (
      await app.request(
        postJson('/api/accuse', {
          culpritIds: truth.culprits,
          method: null,
          keyEvidenceId: null,
        }),
      )
    ).json()) as AccuseResponse;
    expect(accuseBody.result?.outcome).toBe('CASE_CLOSED');

    // Advance time and call /api/init again -> done === true, frozen elapsedSec & result
    clock.advanceSec(120);
    const secondInit = (await (
      await app.request('/api/init')
    ).json()) as InitResponse;
    expect(secondInit.session.done).toBe(true);
    expect(secondInit.session.elapsedSec).toBe(30);
    expect(secondInit.session.result).toEqual(accuseBody.result);

    // Further actions must fail with 409 CASE_ALREADY_FINISHED
    const inspectAfter = await app.request(
      postJson('/api/inspect', { objectId: truth.sceneObjects[0]!.id }),
    );
    expect(inspectAfter.status).toBe(409);
    expect(((await inspectAfter.json()) as ApiErrorResponse).error.code).toBe(
      'CASE_ALREADY_FINISHED',
    );

    const askAfter = await app.request(
      postJson('/api/ask', { suspectId: truth.suspects[0]!.id }),
    );
    expect(askAfter.status).toBe(409);
    expect(((await askAfter.json()) as ApiErrorResponse).error.code).toBe(
      'CASE_ALREADY_FINISHED',
    );

    const accuseAfter = await app.request(
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(accuseAfter.status).toBe(409);
    expect(((await accuseAfter.json()) as ApiErrorResponse).error.code).toBe(
      'CASE_ALREADY_FINISHED',
    );
  });

  it('shares a single session across two concurrent first GET /api/init requests', async () => {
    const { app, redis } = createHarness();

    const [resA, resB] = await Promise.all([
      app.request('/api/init'),
      app.request('/api/init'),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const bodyA = (await resA.json()) as InitResponse;
    const bodyB = (await resB.json()) as InitResponse;

    expect(bodyA.session.startedAt).toBe(bodyB.session.startedAt);
    expect(bodyA.session).toEqual(bodyB.session);
    // 2 rate-limit incrBy + 1 session SET NX + 1 stats.played marker SET NX + 1 stats.played hIncrBy
    expect(redis.writeCount).toBe(5);
  });

  it('creates a brand new case and fresh session after UTC midnight rollover', async () => {
    // 2026-12-01 23:59:59 UTC (Tuesday)
    const { app, clock, getTruthCase } = createHarness({
      initialMs: Date.UTC(2026, 11, 1, 23, 59, 59),
    });
    const tueTruth = getTruthCase('2026-12-01');

    const tueInit = (await (await app.request('/api/init')).json()) as InitResponse;
    expect(tueInit.case.date).toBe('2026-12-01');
    expect(tueInit.case.twist.id).toBe('tue_fake_evidence');

    await app.request(
      postJson('/api/inspect', { objectId: tueTruth.sceneObjects[0]!.id }),
    );

    // Cross UTC midnight -> 2026-12-02 00:00:00 UTC (Wednesday)
    clock.advanceSec(1);
    const wedInit = (await (await app.request('/api/init')).json()) as InitResponse;
    expect(wedInit.case.date).toBe('2026-12-02');
    expect(wedInit.case.twist.id).toBe('wed_accomplices');
    expect(wedInit.case.twist.culpritCount).toBe(2);
    expect(wedInit.session.inspectedObjectIds).toEqual([]);
    expect(wedInit.session.done).toBe(false);
    expect(wedInit.session.startedAt).toBe(Date.UTC(2026, 11, 2, 0, 0, 0));
  });

  it('returns 401 UNAUTHORIZED when getContext throws UnauthenticatedError', async () => {
    const { app } = createHarness({
      getContext: () => {
        throw new UnauthenticatedError();
      },
    });

    const requests: Request[] = [
      new Request('http://localhost/api/init', { method: 'GET' }),
      postJson('/api/inspect', { objectId: 'obj_laptop' }),
      postJson('/api/ask', { suspectId: 's0' }),
      postJson('/api/refute', { statementId: 'st_0', evidenceId: 'ev_0' }),
      postJson('/api/accuse', {
        culpritIds: ['s0'],
        method: null,
        keyEvidenceId: null,
      }),
    ];

    for (const req of requests) {
      const res = await app.request(req);
      expect(res.status).toBe(401);
      const body = (await res.json()) as ApiErrorResponse;
      expect(body.v).toBe(1);
      expect(body.error.code).toBe('UNAUTHORIZED');
      expect(body.error.message.length).toBeGreaterThan(0);
    }
  });

  it('rejects actions before /api/init with 409 INVALID_ACTION_ORDER', async () => {
    const { app } = createHarness();

    const requests: Request[] = [
      postJson('/api/inspect', { objectId: 'obj_laptop' }),
      postJson('/api/ask', { suspectId: 's0' }),
      postJson('/api/refute', { statementId: 'st_0', evidenceId: 'ev_0' }),
      postJson('/api/accuse', {
        culpritIds: ['s0'],
        method: null,
        keyEvidenceId: null,
      }),
    ];

    for (const req of requests) {
      const res = await app.request(req);
      expect(res.status).toBe(409);
      const body = (await res.json()) as ApiErrorResponse;
      expect(body.v).toBe(1);
      expect(body.error.code).toBe('INVALID_ACTION_ORDER');
    }
  });

  it('validates request bodies strictly and rejects bad JSON, missing, or unknown fields with 400 BAD_REQUEST', async () => {
    const { app, clock } = createHarness();
    await app.request('/api/init');

    // Malformed JSON
    const badJsonRes = await app.request(
      new Request('http://localhost/api/inspect', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not-json',
      }),
    );
    expect(badJsonRes.status).toBe(400);
    expect(((await badJsonRes.json()) as ApiErrorResponse).error.code).toBe(
      'BAD_REQUEST',
    );

    const invalidCases: Array<[string, unknown]> = [
      ['/api/inspect', null],
      ['/api/inspect', []],
      ['/api/inspect', {}],
      ['/api/inspect', { objectId: '' }],
      ['/api/inspect', { objectId: 123 }],
      ['/api/inspect', { objectId: 'obj_laptop', extra: true }],
      ['/api/ask', {}],
      ['/api/ask', { suspectId: '   ' }],
      ['/api/ask', { suspectId: 's0', score: 9999 }],
      ['/api/refute', { statementId: 'st_0' }],
      ['/api/refute', { statementId: 'st_0', evidenceId: '' }],
      ['/api/refute', { statementId: 'st_0', evidenceId: 'ev_0', extra: 1 }],
      ['/api/accuse', { culpritIds: ['s0'] }], // missing explicit null method/keyEvidenceId
      ['/api/accuse', { culpritIds: 's0', method: null, keyEvidenceId: null }],
      ['/api/accuse', { culpritIds: [''], method: null, keyEvidenceId: null }],
      [
        '/api/accuse',
        {
          culpritIds: ['s0'],
          method: { room: 'mod_office', slot: '99:00' },
          keyEvidenceId: null,
        },
      ],
      [
        '/api/accuse',
        {
          culpritIds: ['s0'],
          method: { room: 'mod_office', slot: '01:00', extra: true },
          keyEvidenceId: null,
        },
      ],
      [
        '/api/accuse',
        {
          culpritIds: ['s0'],
          method: null,
          keyEvidenceId: null,
          score: 999999,
        },
      ],
    ];

    for (const [path, body] of invalidCases) {
      clock.advanceSec(1);
      const res = await app.request(postJson(path, body));
      expect(res.status, `${path} with ${JSON.stringify(body)}`).toBe(400);
      const errBody = (await res.json()) as ApiErrorResponse;
      expect(errBody.v).toBe(1);
      expect(errBody.error.code).toBe('BAD_REQUEST');
    }
  });

  it('maps engine domain errors to sensible HTTP statuses (400/404/409/423)', async () => {
    const { app, clock, getTruthCase } = createHarness();
    const truth = getTruthCase('2026-12-01');
    await app.request('/api/init');

    // 404 NOT_FOUND for unknown scene object / suspect
    const notFoundObj = await app.request(
      postJson('/api/inspect', { objectId: 'obj_nonexistent' }),
    );
    expect(notFoundObj.status).toBe(404);
    expect(((await notFoundObj.json()) as ApiErrorResponse).error.code).toBe(
      'NOT_FOUND',
    );

    const notFoundSuspect = await app.request(
      postJson('/api/ask', { suspectId: 's99' }),
    );
    expect(notFoundSuspect.status).toBe(404);
    expect(((await notFoundSuspect.json()) as ApiErrorResponse).error.code).toBe(
      'NOT_FOUND',
    );

    // 409 INVALID_ACTION_ORDER when refuting before inspecting/asking
    const keyEv = truth.evidence.find((e) => e.id === truth.keyEvidenceIds[0])!;
    const outOfOrder = await app.request(
      postJson('/api/refute', {
        statementId: keyEv.refutes!,
        evidenceId: keyEv.id,
      }),
    );
    expect(outOfOrder.status).toBe(409);
    expect(((await outOfOrder.json()) as ApiErrorResponse).error.code).toBe(
      'INVALID_ACTION_ORDER',
    );

    // Inspect key evidence + ask suspect, then refute correctly, then repeat -> 409 ALREADY_REFUTED
    const keyEvObj = truth.sceneObjects.find(
      (o) => o.kind === 'evidence' && o.evidenceId === keyEv.id,
    )!;
    const targetStmt = truth.statements.find((s) => s.id === keyEv.refutes!)!;
    await app.request(postJson('/api/inspect', { objectId: keyEvObj.id }));
    await app.request(postJson('/api/ask', { suspectId: targetStmt.by }));
    const firstRefute = await app.request(
      postJson('/api/refute', {
        statementId: targetStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(firstRefute.status).toBe(200);

    const dupRefute = await app.request(
      postJson('/api/refute', {
        statementId: targetStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(dupRefute.status).toBe(409);
    expect(((await dupRefute.json()) as ApiErrorResponse).error.code).toBe(
      'ALREADY_REFUTED',
    );

    // Exhaust credibility with 3 wrong refutes -> 4th refute returns 423 NO_CREDIBILITY
    clock.advanceSec(1);
    const otherStmt = truth.statements.find(
      (s) => s.by === targetStmt.by && !s.isBonus && s.id !== targetStmt.id,
    )!;
    for (let i = 0; i < 3; i++) {
      const wrongRef = await app.request(
        postJson('/api/refute', {
          statementId: otherStmt.id,
          evidenceId: keyEv.id,
        }),
      );
      expect(wrongRef.status).toBe(200);
    }
    const lockedRef = await app.request(
      postJson('/api/refute', {
        statementId: otherStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(lockedRef.status).toBe(423);
    expect(((await lockedRef.json()) as ApiErrorResponse).error.code).toBe(
      'NO_CREDIBILITY',
    );

    // 400 INVALID_CULPRIT_COUNT (sending 2 culprits on Tuesday)
    const badCount = await app.request(
      postJson('/api/accuse', {
        culpritIds: [truth.suspects[0]!.id, truth.suspects[1]!.id],
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(badCount.status).toBe(400);
    expect(((await badCount.json()) as ApiErrorResponse).error.code).toBe(
      'INVALID_CULPRIT_COUNT',
    );

    // 409 DUPLICATE_ACCUSATION
    const innocentId = truth.suspects.find(
      (s) => !truth.culprits.includes(s.id),
    )!.id;
    const firstAccuse = await app.request(
      postJson('/api/accuse', {
        culpritIds: [innocentId],
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(firstAccuse.status).toBe(200);

    const dupAccuse = await app.request(
      postJson('/api/accuse', {
        culpritIds: [innocentId],
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(dupAccuse.status).toBe(409);
    expect(((await dupAccuse.json()) as ApiErrorResponse).error.code).toBe(
      'DUPLICATE_ACCUSATION',
    );
  });
});
