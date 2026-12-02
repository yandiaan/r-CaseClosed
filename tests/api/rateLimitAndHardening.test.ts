import { describe, expect, it } from 'vitest';
import { createApiApp } from '../../src/server/api/app';
import { generateCase } from '../../src/server/core/caseGenerator';
import {
  UnauthenticatedError,
  type RequestContext,
} from '../../src/server/devvit/context';
import type { Clock } from '../../src/server/storage/clock';
import {
  leaderboardDayKey,
  leaderboardWeekKey,
  suspiciousKey,
} from '../../src/server/storage/keys';
import { createMemoryRedis } from '../../src/server/storage/memoryRedis';
import { createSessionStore } from '../../src/server/storage/sessionStore';
import type { SessionRecord } from '../../src/server/core/engine';
import type {
  AccuseResponse,
  ApiErrorResponse,
  RefuteResponse,
} from '../../src/shared/types/api';

const TEST_SECRET = 'hardening-test-secret';

function createMutableClock(initialMs: number): Clock & {
  advanceMs(ms: number): void;
  advanceSec(sec: number): void;
} {
  let current = initialMs;
  return {
    now: () => current,
    advanceMs(ms: number) {
      current += ms;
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

function createHarness(initialMs = Date.UTC(2026, 11, 1, 8, 0, 0)) {
  const clock = createMutableClock(initialMs);
  const redis = createMemoryRedis({ clock });
  let activeCtx: RequestContext = {
    userId: 't2_user_a',
    username: 'detective_a',
    subredditId: 't5_caseclosed',
    subredditName: 'CaseClosed',
  };

  const app = createApiApp({
    redis,
    clock,
    getContext: () => activeCtx,
    getPostId: () => 't3_post_today',
    getSecret: async () => TEST_SECRET,
  });

  const setUser = (userId: string, username: string) => {
    activeCtx = {
      ...activeCtx,
      userId,
      username,
    };
  };

  const getTruthCase = (date: string) =>
    generateCase({
      secret: TEST_SECRET,
      subredditId: activeCtx.subredditId,
      subredditName: activeCtx.subredditName,
      date,
    });

  return { app, redis, clock, setUser, getTruthCase };
}

describe('A-22 hardening: rate limiting, order checks, suspicious finish, concurrency', () => {
  it('enforces 10 req/s per userId boundary, sets Retry-After, and resets in next window', async () => {
    const { app, clock } = createHarness(Date.UTC(2026, 11, 1, 8, 0, 0));

    // Requests 1..10 succeed in the same 1s window
    for (let i = 0; i < 10; i++) {
      const res = await app.request('/api/player');
      expect(res.status, `request #${i + 1}`).toBe(200);
    }

    // 11th request in the same window -> 429 RATE_LIMITED + Retry-After header
    const blocked = await app.request('/api/player');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('1');
    const errBody = (await blocked.json()) as ApiErrorResponse;
    expect(errBody.v).toBe(1);
    expect(errBody.error.code).toBe('RATE_LIMITED');

    // Advancing 500ms (still inside the same 1s bucket) stays rate-limited
    clock.advanceMs(500);
    const stillBlocked = await app.request('/api/player');
    expect(stillBlocked.status).toBe(429);
    expect(stillBlocked.headers.get('Retry-After')).toBe('1');

    // Advancing into the next 1s window restores quota
    clock.advanceMs(500);
    const nextWindow = await app.request('/api/player');
    expect(nextWindow.status).toBe(200);
  });

  it('excludes /api/health from rate limiting and does not consume user quota', async () => {
    const { app } = createHarness();

    for (let i = 0; i < 20; i++) {
      const res = await app.request('/api/health');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, service: 'case-closed' });
    }

    // User still has their full 10 req/s quota on authenticated endpoints
    for (let i = 0; i < 10; i++) {
      const res = await app.request('/api/player');
      expect(res.status).toBe(200);
    }
    const eleventh = await app.request('/api/player');
    expect(eleventh.status).toBe(429);
  });

  it('isolates rate limits per userId and rate-limits /api/player/avatar spam', async () => {
    const { app, setUser } = createHarness();

    for (let i = 0; i < 10; i++) {
      const res = await app.request(
        postJson('/api/player/avatar', { avatarId: i % 2 === 0 ? 'nara' : 'arga' }),
      );
      expect(res.status).toBe(200);
    }
    const spamBlocked = await app.request(
      postJson('/api/player/avatar', { avatarId: 'amara' }),
    );
    expect(spamBlocked.status).toBe(429);
    expect(spamBlocked.headers.get('Retry-After')).toBe('1');

    // A second user has an independent bucket in the exact same 1s window
    setUser('t2_user_b', 'detective_b');
    for (let i = 0; i < 10; i++) {
      const res = await app.request('/api/player');
      expect(res.status).toBe(200);
    }
    expect((await app.request('/api/player')).status).toBe(429);
  });

  it('returns 401 before rate limit so anonymous requests do not increment Redis rate limit keys', async () => {
    const clock = createMutableClock(Date.UTC(2026, 11, 1, 8, 0, 0));
    const redis = createMemoryRedis({ clock });
    const app = createApiApp({
      redis,
      clock,
      getContext: () => {
        throw new UnauthenticatedError();
      },
      getSecret: async () => TEST_SECRET,
    });

    for (let i = 0; i < 15; i++) {
      const res = await app.request('/api/player');
      expect(res.status).toBe(401);
    }
    expect(redis.writeCount).toBe(0);
  });

  it('rejects out-of-order actions across inspect, ask, refute, accuse, and share', async () => {
    const { app, clock, getTruthCase } = createHarness();
    const truth = getTruthCase('2026-12-01');

    // Before /api/init: all session-bound actions return 409 INVALID_ACTION_ORDER
    for (const req of [
      postJson('/api/inspect', { objectId: truth.sceneObjects[0]!.id }),
      postJson('/api/ask', { suspectId: truth.suspects[0]!.id }),
      postJson('/api/refute', {
        statementId: truth.statements[0]!.id,
        evidenceId: truth.evidence[0]!.id,
      }),
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
      postJson('/api/share', {}),
    ]) {
      const res = await app.request(req);
      expect(res.status).toBe(409);
      expect(((await res.json()) as ApiErrorResponse).error.code).toBe(
        'INVALID_ACTION_ORDER',
      );
    }

    clock.advanceSec(1);
    await app.request('/api/init');

    // Share before case is finished -> 409 CASE_NOT_FINISHED
    const earlyShare = await app.request(postJson('/api/share', {}));
    expect(earlyShare.status).toBe(409);
    expect(((await earlyShare.json()) as ApiErrorResponse).error.code).toBe(
      'CASE_NOT_FINISHED',
    );

    // Refute with unheard statement (even if evidence is found) -> 409 INVALID_ACTION_ORDER
    const keyEv = truth.evidence.find((e) => e.id === truth.keyEvidenceIds[0])!;
    const keyEvObj = truth.sceneObjects.find(
      (o) => o.kind === 'evidence' && o.evidenceId === keyEv.id,
    )!;
    const targetStmt = truth.statements.find((s) => s.id === keyEv.refutes!)!;

    await app.request(postJson('/api/inspect', { objectId: keyEvObj.id }));
    const unheardRefute = await app.request(
      postJson('/api/refute', {
        statementId: targetStmt.id,
        evidenceId: keyEv.id,
      }),
    );
    expect(unheardRefute.status).toBe(409);
    expect(((await unheardRefute.json()) as ApiErrorResponse).error.code).toBe(
      'INVALID_ACTION_ORDER',
    );

    // Refute locked bonus statement before unlocking it -> 409 INVALID_ACTION_ORDER
    const bonusStmt = truth.statements.find(
      (s) => s.isBonus && s.unlockedByStmtId === targetStmt.id,
    );
    await app.request(postJson('/api/ask', { suspectId: targetStmt.by }));
    if (bonusStmt) {
      const lockedBonusRefute = await app.request(
        postJson('/api/refute', {
          statementId: bonusStmt.id,
          evidenceId: keyEv.id,
        }),
      );
      expect(lockedBonusRefute.status).toBe(409);
      expect(((await lockedBonusRefute.json()) as ApiErrorResponse).error.code).toBe(
        'INVALID_ACTION_ORDER',
      );
    }

    // Refute with unfound evidence -> 409 INVALID_ACTION_ORDER
    const otherEv = truth.evidence.find((e) => e.id !== keyEv.id)!;
    const unfoundEvRefute = await app.request(
      postJson('/api/refute', {
        statementId: targetStmt.id,
        evidenceId: otherEv.id,
      }),
    );
    expect(unfoundEvRefute.status).toBe(409);
    expect(((await unfoundEvRefute.json()) as ApiErrorResponse).error.code).toBe(
      'INVALID_ACTION_ORDER',
    );
  });

  it('records suspicious marker susp:{date} for < 15s finishes and leaves leaderboards untouched', async () => {
    const { app, redis, clock, getTruthCase } = createHarness();
    const date = '2026-12-01';
    const truth = getTruthCase(date);

    await app.request('/api/init');
    clock.advanceSec(14); // < 15s threshold

    const accRes = await app.request(
      postJson('/api/accuse', {
        culpritIds: truth.culprits,
        method: null,
        keyEvidenceId: null,
      }),
    );
    expect(accRes.status).toBe(200);
    const body = (await accRes.json()) as AccuseResponse;
    expect(body.result?.flaggedFast).toBe(true);
    expect(body.result?.rankInSub).toBeNull();

    // Leaderboards untouched
    expect(await redis.zScore(leaderboardDayKey(date), 't2_user_a')).toBeUndefined();
    expect(await redis.zScore(leaderboardWeekKey('2026-W49'), 't2_user_a')).toBeUndefined();

    // Per-date suspicious marker recorded for moderators/recap
    const rawMarker = await redis.hGet(suspiciousKey(date), 't2_user_a');
    expect(rawMarker).toBeDefined();
    expect(JSON.parse(rawMarker!)).toMatchObject({
      username: 'detective_a',
      elapsedSec: 14,
      outcome: 'CASE_CLOSED',
    });
  });

  it('serializes concurrent POST /api/refute requests so neither write is lost', async () => {
    const { app, redis, clock, getTruthCase } = createHarness();
    const date = '2026-12-01';
    const truth = getTruthCase(date);

    // Find two distinct refutable statements and their corresponding evidence
    const refutablePairs = truth.evidence
      .filter((ev) => !ev.fake && ev.refutes !== undefined)
      .map((ev) => {
        const stmt = truth.statements.find((s) => s.id === ev.refutes!)!;
        const obj = truth.sceneObjects.find(
          (o) => o.kind === 'evidence' && o.evidenceId === ev.id,
        )!;
        return { ev, stmt, obj };
      })
      .filter((pair) => !pair.stmt.isBonus);

    expect(refutablePairs.length).toBeGreaterThanOrEqual(2);
    const [pairA, pairB] = [refutablePairs[0]!, refutablePairs[1]!];

    await app.request('/api/init');
    await app.request(postJson('/api/inspect', { objectId: pairA.obj.id }));
    await app.request(postJson('/api/inspect', { objectId: pairB.obj.id }));
    await app.request(postJson('/api/ask', { suspectId: pairA.stmt.by }));
    if (pairB.stmt.by !== pairA.stmt.by) {
      await app.request(postJson('/api/ask', { suspectId: pairB.stmt.by }));
    }
    clock.advanceSec(1);

    // Fire two concurrent refutes for different statements
    const [resA, resB] = await Promise.all([
      app.request(
        postJson('/api/refute', {
          statementId: pairA.stmt.id,
          evidenceId: pairA.ev.id,
        }),
      ),
      app.request(
        postJson('/api/refute', {
          statementId: pairB.stmt.id,
          evidenceId: pairB.ev.id,
        }),
      ),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const bodyA = (await resA.json()) as RefuteResponse;
    const bodyB = (await resB.json()) as RefuteResponse;
    expect(bodyA.correct).toBe(true);
    expect(bodyB.correct).toBe(true);

    const store = createSessionStore<SessionRecord>(redis, { clock });
    const stored = await store.getVersioned(date, 't2_user_a');
    expect(stored).not.toBeNull();
    expect(stored!.session.refutedStatementIds).toContain(pairA.stmt.id);
    expect(stored!.session.refutedStatementIds).toContain(pairB.stmt.id);
    expect(stored!.session.refutedStatementIds).toHaveLength(2);
    expect(stored!.session.log.filter((entry) => entry.type === 'refute')).toHaveLength(2);
  });
});
