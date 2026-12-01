import { describe, expect, it } from 'vitest';
import { generateCase } from '../../src/server/core/caseGenerator';
import {
  accuse,
  ask,
  createSession,
  inspect,
  refute,
  toSessionState,
  type SessionRecord,
} from '../../src/server/core/engine';
import type { Case, TwistId } from '../../src/server/core/types';
import type {
  AccuseResponse,
  AskResponse,
  InspectResponse,
  RefuteResponse,
  SessionState,
} from '../../src/shared/types/api';

const TWIST_DATES: ReadonlyArray<{ date: string; twistId: TwistId }> = [
  { date: '2026-12-07', twistId: 'mon_warmup' },
  { date: '2026-12-01', twistId: 'tue_fake_evidence' },
  { date: '2026-12-02', twistId: 'wed_accomplices' },
  { date: '2026-12-03', twistId: 'thu_normal' },
  { date: '2026-12-04', twistId: 'fri_normal' },
  { date: '2026-12-05', twistId: 'sat_time_attack' },
  { date: '2026-12-06', twistId: 'sun_cold_case' },
];

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function playScriptedPerfect(c: Case, startedAt: number): {
  session: SessionRecord;
  accuseResponse: AccuseResponse;
} {
  let s = createSession(c, startedAt);
  let t = startedAt + 1000;

  // 1. Inspect every crime-scene hotspot
  for (const obj of c.sceneObjects) {
    const res = inspect(c, s, obj.id, t);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.message);
    s = res.session;
    t += 1000;
  }

  // 2. Ask every suspect
  for (const sus of c.suspects) {
    const res = ask(c, s, sus.id, t);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.message);
    s = res.session;
    t += 1000;
  }

  // 3. Refute every statement linked to a real key evidence
  for (const keyEvId of c.keyEvidenceIds) {
    const ev = c.evidence.find((item) => item.id === keyEvId);
    expect(ev).toBeDefined();
    expect(ev?.fake).not.toBe(true);
    expect(ev?.refutes).toBeDefined();

    const res = refute(c, s, ev!.refutes!, ev!.id, t);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.message);
    expect(res.response.correct).toBe(true);
    expect(res.response.newStatement).not.toBeNull();
    expect(res.response.newStatement?.isBonus).toBe(true);
    s = res.session;
    t += 1000;
  }

  // 4. Accuse with exact culprits + method + keyEvidenceId (at >= 20s elapsed)
  const finalTime = Math.max(t, startedAt + 20_000);
  const accRes = accuse(
    c,
    s,
    {
      culpritIds: c.culprits,
      method: c.method,
      keyEvidenceId: c.keyEvidenceIds[0]!,
    },
    finalTime,
  );
  expect(accRes.ok).toBe(true);
  if (!accRes.ok) throw new Error(accRes.message);

  return { session: accRes.session, accuseResponse: accRes.response };
}

describe('engine.ts — pure game engine (A-08..A-10)', () => {
  it.each(TWIST_DATES)(
    'completes happy path to PERFECT for $twistId ($date)',
    ({ date, twistId }) => {
      const c = generateCase({
        secret: `happy-${twistId}`,
        subredditId: 't5_happy',
        subredditName: 'r/HappyTest',
        date,
      });
      expect(c.twist.id).toBe(twistId);

      const startedAt = 1_700_000_000_000;
      const { session, accuseResponse } = playScriptedPerfect(c, startedAt);

      const typedAccuse: AccuseResponse = accuseResponse;
      expect(typedAccuse.v).toBe(1);
      expect(typedAccuse.correct).toBe(true);
      expect(typedAccuse.perfect).toBe(true);
      expect(typedAccuse.triesLeft).toBe(3);
      expect(typedAccuse.result).not.toBeNull();
      expect(typedAccuse.result?.outcome).toBe('PERFECT');
      expect(typedAccuse.result?.flaggedFast).toBe(false);
      expect(typedAccuse.result?.reveal.culpritIds).toEqual(c.culprits);
      expect(typedAccuse.result?.reveal.method).toEqual(c.method);
      expect(typedAccuse.result?.score).toBeGreaterThan(0);

      expect(session.done).toBe(true);
      expect(session.credibility).toBe(3);
      expect(session.triesLeft).toBe(3);

      const state: SessionState = toSessionState(c, session, startedAt + 60_000);
      expect(state.done).toBe(true);
      expect(state.evidence).toHaveLength(c.evidence.length);
      expect(state.result).toEqual(typedAccuse.result);
      expect(state.statements.some((st) => st.isBonus)).toBe(true);
    },
  );

  it('supports re-inspecting hotspots, re-asking suspects, and bonus statement unlocking', () => {
    const c = generateCase({
      secret: 'reinspect-seed',
      subredditId: 't5_re',
      subredditName: 'r/ReTest',
      date: '2026-12-01',
    });
    const startedAt = 1_700_000_000_000;
    let s = createSession(c, startedAt);

    const evObj = c.sceneObjects.find((o) => o.kind === 'evidence')!;
    const decoyObj = c.sceneObjects.find((o) => o.kind === 'decoy')!;

    // First inspect on evidence object
    const ins1 = inspect(c, s, evObj.id, startedAt + 1000);
    expect(ins1.ok).toBe(true);
    if (!ins1.ok) throw new Error(ins1.message);
    const resp1: InspectResponse = ins1.response;
    expect(resp1.alreadyInspected).toBe(false);
    expect(resp1.evidence?.id).toBe(evObj.evidenceId);
    s = ins1.session;

    // Second inspect on same evidence object
    const ins2 = inspect(c, s, evObj.id, startedAt + 2000);
    expect(ins2.ok).toBe(true);
    if (!ins2.ok) throw new Error(ins2.message);
    expect(ins2.response.alreadyInspected).toBe(true);
    expect(ins2.session.inspectedObjectIds).toEqual([evObj.id]);
    s = ins2.session;

    // Inspect decoy
    const insDecoy = inspect(c, s, decoyObj.id, startedAt + 3000);
    expect(insDecoy.ok).toBe(true);
    if (!insDecoy.ok) throw new Error(insDecoy.message);
    expect(insDecoy.response.evidence).toBeNull();
    expect(insDecoy.response.text.key).toBe(decoyObj.textKey);
    s = insDecoy.session;

    // Inspect remaining objects so key evidence is found
    for (const obj of c.sceneObjects) {
      if (!s.inspectedObjectIds.includes(obj.id)) {
        const r = inspect(c, s, obj.id, startedAt + 3500);
        if (!r.ok) throw new Error(r.message);
        s = r.session;
      }
    }

    // Ask culprit, refute key statement, then re-ask culprit -> bonus statement appears
    const keyEv = c.evidence.find((e) => e.id === c.keyEvidenceIds[0])!;
    const keyStmt = c.statements.find((st) => st.id === keyEv.refutes)!;

    const ask1 = ask(c, s, keyStmt.by, startedAt + 4000);
    expect(ask1.ok).toBe(true);
    if (!ask1.ok) throw new Error(ask1.message);
    const askResp1: AskResponse = ask1.response;
    expect(askResp1.statements).toHaveLength(2);
    expect(askResp1.statements.every((st) => !st.isBonus)).toBe(true);
    s = ask1.session;

    // Before done, toSessionState must never expose result/reveal
    const midState = toSessionState(c, s, startedAt + 4500);
    expect(midState.done).toBe(false);
    expect(midState.result).toBeNull();

    const ref1 = refute(c, s, keyStmt.id, keyEv.id, startedAt + 5000);
    expect(ref1.ok).toBe(true);
    if (!ref1.ok) throw new Error(ref1.message);
    const refResp1: RefuteResponse = ref1.response;
    expect(refResp1.correct).toBe(true);
    expect(refResp1.credibility).toBe(3);
    expect(refResp1.newStatement).not.toBeNull();
    s = ref1.session;

    const ask2 = ask(c, s, keyStmt.by, startedAt + 6000);
    expect(ask2.ok).toBe(true);
    if (!ask2.ok) throw new Error(ask2.message);
    expect(ask2.response.statements.length).toBeGreaterThanOrEqual(3);
    expect(
      ask2.response.statements.some(
        (st) => st.id === refResp1.newStatement!.id && st.isBonus,
      ),
    ).toBe(true);
    expect(
      ask2.response.statements.find((st) => st.id === keyStmt.id)?.refuted,
    ).toBe(true);
    expect(ask2.session.askedSuspectIds).toEqual([keyStmt.by]);
  });

  it('handles fake evidence refutation as wrong and allows reversed culprit order on Wednesday', () => {
    const tueCase = generateCase({
      secret: 'fake-ev-test',
      subredditId: 't5_fake',
      subredditName: 'r/FakeTest',
      date: '2026-12-01', // tue_fake_evidence
    });
    const t0 = 1_700_000_000_000;
    let s = createSession(tueCase, t0);
    for (const obj of tueCase.sceneObjects) {
      const r = inspect(tueCase, s, obj.id, t0 + 1000);
      if (!r.ok) throw new Error(r.message);
      s = r.session;
    }
    const fakeEv = tueCase.evidence.find((e) => e.fake === true)!;
    const keyStmt = tueCase.statements.find(
      (st) => st.id === tueCase.evidence.find((e) => e.id === tueCase.keyEvidenceIds[0])!.refutes,
    )!;
    const askRes = ask(tueCase, s, keyStmt.by, t0 + 2000);
    if (!askRes.ok) throw new Error(askRes.message);
    s = askRes.session;

    const fakeRef = refute(tueCase, s, keyStmt.id, fakeEv.id, t0 + 3000);
    expect(fakeRef.ok).toBe(true);
    if (!fakeRef.ok) throw new Error(fakeRef.message);
    expect(fakeRef.response.correct).toBe(false);
    expect(fakeRef.response.credibility).toBe(2);
    expect(fakeRef.response.newStatement).toBeNull();

    // Wednesday reversed order culprits + wrong method -> CASE_CLOSED (not PERFECT)
    const wedCase = generateCase({
      secret: 'wed-order-test',
      subredditId: 't5_wed',
      subredditName: 'r/WedTest',
      date: '2026-12-02', // wed_accomplices
    });
    expect(wedCase.culprits).toHaveLength(2);
    let sw = createSession(wedCase, t0);
    const wedKeyObj = wedCase.sceneObjects.find(
      (o) => o.evidenceId === wedCase.keyEvidenceIds[0],
    )!;
    const wedIns = inspect(wedCase, sw, wedKeyObj.id, t0 + 1000);
    if (!wedIns.ok) throw new Error(wedIns.message);
    sw = wedIns.session;
    const reversedCulprits = [...wedCase.culprits].reverse();
    const acc = accuse(
      wedCase,
      sw,
      {
        culpritIds: reversedCulprits,
        method: null,
        keyEvidenceId: wedCase.keyEvidenceIds[0]!,
      },
      t0 + 10_000,
    );
    expect(acc.ok).toBe(true);
    if (!acc.ok) throw new Error(acc.message);
    expect(acc.response.correct).toBe(true);
    expect(acc.response.perfect).toBe(false);
    expect(acc.response.result?.outcome).toBe('CASE_CLOSED');
    expect(acc.response.result?.flaggedFast).toBe(true);
  });

  it('rejects every invalid action with the expected ApiErrorCode', () => {
    const c = generateCase({
      secret: 'error-paths-seed',
      subredditId: 't5_err',
      subredditName: 'r/ErrTest',
      date: '2026-12-01',
    });
    const wedCase = generateCase({
      secret: 'error-paths-wed',
      subredditId: 't5_err',
      subredditName: 'r/ErrTest',
      date: '2026-12-02',
    });

    const t0 = 1_700_000_000_000;
    let s = createSession(c, t0);

    // BAD_REQUEST & NOT_FOUND on inspect / ask
    expect(inspect(c, s, '', t0)).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    expect(inspect(c, s, 'obj_missing', t0)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(ask(c, s, '', t0)).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    expect(ask(c, s, 's999', t0)).toMatchObject({ ok: false, code: 'NOT_FOUND' });

    const keyEv = c.evidence.find((e) => e.id === c.keyEvidenceIds[0])!;
    const keyObj = c.sceneObjects.find((o) => o.evidenceId === keyEv.id)!;
    const keyStmt = c.statements.find((st) => st.id === keyEv.refutes)!;
    const bonusStmt = c.statements.find(
      (st) => st.isBonus && st.unlockedByStmtId === keyStmt.id,
    )!;

    // BAD_REQUEST & NOT_FOUND on refute
    expect(refute(c, s, '', keyEv.id, t0)).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    expect(refute(c, s, 'st_missing', keyEv.id, t0)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(refute(c, s, keyStmt.id, 'ev_missing', t0)).toMatchObject({ ok: false, code: 'NOT_FOUND' });

    // INVALID_ACTION_ORDER: neither heard nor found
    expect(refute(c, s, keyStmt.id, keyEv.id, t0)).toMatchObject({
      ok: false,
      code: 'INVALID_ACTION_ORDER',
    });

    // INVALID_ACTION_ORDER: found evidence, but statement not heard yet
    s = (inspect(c, s, keyObj.id, t0 + 100) as { session: SessionRecord }).session;
    expect(refute(c, s, keyStmt.id, keyEv.id, t0 + 200)).toMatchObject({
      ok: false,
      code: 'INVALID_ACTION_ORDER',
    });

    // INVALID_ACTION_ORDER: heard statement, but another evidence not found yet
    s = (ask(c, s, keyStmt.by, t0 + 300) as { session: SessionRecord }).session;
    const otherEv = c.evidence.find((e) => e.id !== keyEv.id)!;
    expect(refute(c, s, keyStmt.id, otherEv.id, t0 + 400)).toMatchObject({
      ok: false,
      code: 'INVALID_ACTION_ORDER',
    });

    // INVALID_ACTION_ORDER: locked bonus statement before unlocking
    expect(refute(c, s, bonusStmt.id, keyEv.id, t0 + 500)).toMatchObject({
      ok: false,
      code: 'INVALID_ACTION_ORDER',
    });

    // Correct refute -> then ALREADY_REFUTED on second attempt
    const refOk = refute(c, s, keyStmt.id, keyEv.id, t0 + 600);
    if (!refOk.ok) throw new Error(refOk.message);
    s = refOk.session;
    expect(refute(c, s, keyStmt.id, keyEv.id, t0 + 700)).toMatchObject({
      ok: false,
      code: 'ALREADY_REFUTED',
    });

    // Exhaust credibility with 3 wrong refutes -> NO_CREDIBILITY on 4th
    const nonKeyStmts = c.statements.filter(
      (st) => !st.isBonus && st.id !== keyStmt.id,
    );
    for (const sus of c.suspects) {
      const r = ask(c, s, sus.id, t0 + 800);
      if (!r.ok) throw new Error(r.message);
      s = r.session;
    }
    for (let i = 0; i < 3; i++) {
      const wrongSt = nonKeyStmts[i]!;
      const r = refute(c, s, wrongSt.id, keyEv.id, t0 + 900 + i);
      expect(r.ok).toBe(true);
      if (!r.ok) throw new Error(r.message);
      expect(r.response.correct).toBe(false);
      s = r.session;
    }
    expect(s.credibility).toBe(0);
    expect(refute(c, s, nonKeyStmts[3]!.id, keyEv.id, t0 + 1000)).toMatchObject({
      ok: false,
      code: 'NO_CREDIBILITY',
    });

    // Accuse validation errors
    expect(
      accuse(c, s, { culpritIds: [], method: null, keyEvidenceId: null }, t0 + 1100),
    ).toMatchObject({ ok: false, code: 'INVALID_CULPRIT_COUNT' });
    expect(
      accuse(
        c,
        s,
        { culpritIds: ['s0', 's1'], method: null, keyEvidenceId: null },
        t0 + 1100,
      ),
    ).toMatchObject({ ok: false, code: 'INVALID_CULPRIT_COUNT' });

    const sw = createSession(wedCase, t0);
    expect(
      accuse(
        wedCase,
        sw,
        { culpritIds: ['s0'], method: null, keyEvidenceId: null },
        t0 + 1100,
      ),
    ).toMatchObject({ ok: false, code: 'INVALID_CULPRIT_COUNT' });
    expect(
      accuse(
        wedCase,
        sw,
        { culpritIds: ['s0', 's0'], method: null, keyEvidenceId: null },
        t0 + 1100,
      ),
    ).toMatchObject({ ok: false, code: 'BAD_REQUEST' });

    expect(
      accuse(c, s, { culpritIds: ['s99'], method: null, keyEvidenceId: null }, t0 + 1100),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(
      accuse(
        c,
        s,
        {
          culpritIds: c.culprits,
          method: { room: 'nonexistent_room', slot: '01:00' },
          keyEvidenceId: null,
        },
        t0 + 1100,
      ),
    ).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    expect(
      accuse(
        c,
        s,
        { culpritIds: c.culprits, method: null, keyEvidenceId: 'ev_missing' },
        t0 + 1100,
      ),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(
      accuse(
        c,
        s,
        { culpritIds: c.culprits, method: c.method, keyEvidenceId: otherEv.id },
        t0 + 1100,
      ),
    ).toMatchObject({ ok: false, code: 'INVALID_ACTION_ORDER' });

    // DUPLICATE_ACCUSATION & COLD_CASE after 3 wrong accusations
    const innocents = c.suspects
      .filter((sus) => !c.culprits.includes(sus.id))
      .map((sus) => sus.id);

    const w1 = accuse(
      c,
      s,
      { culpritIds: [innocents[0]!], method: null, keyEvidenceId: null },
      t0 + 2000,
    );
    expect(w1.ok).toBe(true);
    if (!w1.ok) throw new Error(w1.message);
    expect(w1.response.correct).toBe(false);
    expect(w1.response.triesLeft).toBe(2);
    expect(w1.response.result).toBeNull();
    s = w1.session;

    expect(
      accuse(
        c,
        s,
        { culpritIds: [innocents[0]!], method: null, keyEvidenceId: null },
        t0 + 2100,
      ),
    ).toMatchObject({ ok: false, code: 'DUPLICATE_ACCUSATION' });

    const w2 = accuse(
      c,
      s,
      { culpritIds: [innocents[1]!], method: null, keyEvidenceId: null },
      t0 + 3000,
    );
    if (!w2.ok) throw new Error(w2.message);
    expect(w2.response.triesLeft).toBe(1);
    s = w2.session;

    const w3 = accuse(
      c,
      s,
      { culpritIds: [innocents[2]!], method: null, keyEvidenceId: null },
      t0 + 4000,
    );
    if (!w3.ok) throw new Error(w3.message);
    expect(w3.response.correct).toBe(false);
    expect(w3.response.triesLeft).toBe(0);
    expect(w3.response.result?.outcome).toBe('COLD_CASE');
    expect(w3.response.result?.score).toBe(0);
    expect(w3.response.result?.reveal.culpritIds).toEqual(c.culprits);
    s = w3.session;

    // CASE_ALREADY_FINISHED on every action after done
    expect(inspect(c, s, keyObj.id, t0 + 5000)).toMatchObject({
      ok: false,
      code: 'CASE_ALREADY_FINISHED',
    });
    expect(ask(c, s, keyStmt.by, t0 + 5000)).toMatchObject({
      ok: false,
      code: 'CASE_ALREADY_FINISHED',
    });
    expect(refute(c, s, nonKeyStmts[3]!.id, keyEv.id, t0 + 5000)).toMatchObject({
      ok: false,
      code: 'CASE_ALREADY_FINISHED',
    });
    expect(
      accuse(c, s, { culpritIds: c.culprits, method: null, keyEvidenceId: null }, t0 + 5000),
    ).toMatchObject({ ok: false, code: 'CASE_ALREADY_FINISHED' });

    // Defensive NO_TRIES_LEFT guard if triesLeft is 0 while done is false
    expect(
      accuse(
        c,
        { ...s, done: false, triesLeft: 0 },
        { culpritIds: c.culprits, method: null, keyEvidenceId: null },
        t0 + 5000,
      ),
    ).toMatchObject({ ok: false, code: 'NO_TRIES_LEFT' });
  });

  it('rejects accuse with unfound keyEvidenceId without mutating session, allows culprit-only, and reaches PERFECT after inspect', () => {
    const c = generateCase({
      secret: 'unfound-key-ev-seed',
      subredditId: 't5_keyev',
      subredditName: 'r/KeyEvTest',
      date: '2026-12-03', // thu_normal
    });
    const t0 = 1_700_000_000_000;
    const keyEvId = c.keyEvidenceIds[0]!;
    const keyObj = c.sceneObjects.find((o) => o.evidenceId === keyEvId)!;

    const freshSession = deepFreeze(createSession(c, t0));
    const snapshotBefore = JSON.stringify(freshSession);

    // Accuse with unfound key evidence -> rejected, session unchanged
    const rejected = accuse(
      c,
      freshSession,
      {
        culpritIds: c.culprits,
        method: c.method,
        keyEvidenceId: keyEvId,
      },
      t0 + 20_000,
    );
    expect(rejected).toMatchObject({
      ok: false,
      code: 'INVALID_ACTION_ORDER',
    });
    expect(JSON.stringify(freshSession)).toBe(snapshotBefore);

    // Culprit-only accusation (keyEvidenceId: null) is unaffected
    const culpritOnly = accuse(
      c,
      freshSession,
      {
        culpritIds: c.culprits,
        method: c.method,
        keyEvidenceId: null,
      },
      t0 + 20_000,
    );
    expect(culpritOnly.ok).toBe(true);
    if (!culpritOnly.ok) throw new Error(culpritOnly.message);
    expect(culpritOnly.response.correct).toBe(true);
    expect(culpritOnly.response.perfect).toBe(false);
    expect(culpritOnly.response.result?.outcome).toBe('CASE_CLOSED');

    // Inspecting the key evidence hotspot first allows PERFECT
    const insRes = inspect(c, freshSession, keyObj.id, t0 + 1_000);
    expect(insRes.ok).toBe(true);
    if (!insRes.ok) throw new Error(insRes.message);

    const perfectRes = accuse(
      c,
      insRes.session,
      {
        culpritIds: c.culprits,
        method: c.method,
        keyEvidenceId: keyEvId,
      },
      t0 + 20_000,
    );
    expect(perfectRes.ok).toBe(true);
    if (!perfectRes.ok) throw new Error(perfectRes.message);
    expect(perfectRes.response.correct).toBe(true);
    expect(perfectRes.response.perfect).toBe(true);
    expect(perfectRes.response.result?.outcome).toBe('PERFECT');
  });

  it('never mutates input Case or SessionRecord (verified with deepFreeze)', () => {
    const c = deepFreeze(
      generateCase({
        secret: 'immutability-seed',
        subredditId: 't5_imm',
        subredditName: 'r/ImmTest',
        date: '2026-12-01',
      }),
    );
    const t0 = 1_700_000_000_000;
    const s0 = deepFreeze(createSession(c, t0));
    const snap0 = JSON.stringify(s0);

    const r1 = inspect(c, s0, c.sceneObjects[0]!.id, t0 + 1000);
    expect(r1.ok).toBe(true);
    if (!r1.ok) throw new Error(r1.message);
    expect(JSON.stringify(s0)).toBe(snap0);

    const s1 = deepFreeze(r1.session);
    const snap1 = JSON.stringify(s1);
    const r2 = ask(c, s1, c.suspects[0]!.id, t0 + 2000);
    expect(r2.ok).toBe(true);
    if (!r2.ok) throw new Error(r2.message);
    expect(JSON.stringify(s1)).toBe(snap1);

    const s2 = deepFreeze(r2.session);
    const snap2 = JSON.stringify(s2);
    const state = toSessionState(c, s2, t0 + 3000);
    expect(state.elapsedSec).toBe(3);
    expect(JSON.stringify(s2)).toBe(snap2);
  });

  it('resumes identically across JSON.parse(JSON.stringify(session)) round-trip', () => {
    const c = generateCase({
      secret: 'resume-seed',
      subredditId: 't5_resume',
      subredditName: 'r/ResumeTest',
      date: '2026-12-02', // wed_accomplices
    });
    const t0 = 1_700_000_000_000;
    let s = createSession(c, t0);

    // Partial progress: inspect 3 objects, ask 2 suspects, 1 wrong accuse
    for (let i = 0; i < 3; i++) {
      const r = inspect(c, s, c.sceneObjects[i]!.id, t0 + (i + 1) * 1000);
      if (!r.ok) throw new Error(r.message);
      s = r.session;
    }
    for (let i = 0; i < 2; i++) {
      const r = ask(c, s, c.suspects[i]!.id, t0 + (i + 4) * 1000);
      if (!r.ok) throw new Error(r.message);
      s = r.session;
    }
    const innocents = c.suspects
      .filter((sus) => !c.culprits.includes(sus.id))
      .map((sus) => sus.id);
    const wrongAcc = accuse(
      c,
      s,
      { culpritIds: [innocents[0]!, innocents[1]!], method: null, keyEvidenceId: null },
      t0 + 10_000,
    );
    if (!wrongAcc.ok) throw new Error(wrongAcc.message);
    s = wrongAcc.session;

    let resumed = JSON.parse(JSON.stringify(s)) as SessionRecord;
    expect(resumed).toEqual(s);

    // Finish both sessions identically
    for (let i = 3; i < c.sceneObjects.length; i++) {
      const rA = inspect(c, s, c.sceneObjects[i]!.id, t0 + 15_000 + i * 1000);
      const rB = inspect(c, resumed, c.sceneObjects[i]!.id, t0 + 15_000 + i * 1000);
      expect(rB).toEqual(rA);
      if (!rA.ok || !rB.ok) throw new Error('Expected inspect success');
      s = rA.session;
      resumed = rB.session;
    }
    for (let i = 2; i < c.suspects.length; i++) {
      const rA = ask(c, s, c.suspects[i]!.id, t0 + 25_000 + i * 1000);
      const rB = ask(c, resumed, c.suspects[i]!.id, t0 + 25_000 + i * 1000);
      expect(rB).toEqual(rA);
      if (!rA.ok || !rB.ok) throw new Error('Expected ask success');
      s = rA.session;
      resumed = rB.session;
    }

    const keyEvId = c.keyEvidenceIds[0]!;
    const keyEv = c.evidence.find((e) => e.id === keyEvId)!;
    const refA = refute(c, s, keyEv.refutes!, keyEv.id, t0 + 35_000);
    const refB = refute(c, resumed, keyEv.refutes!, keyEv.id, t0 + 35_000);
    expect(refB).toEqual(refA);
    if (!refA.ok || !refB.ok) throw new Error('Expected refute success');
    s = refA.session;
    resumed = refB.session;

    const finA = accuse(
      c,
      s,
      { culpritIds: c.culprits, method: c.method, keyEvidenceId: keyEvId },
      t0 + 45_000,
    );
    const finB = accuse(
      c,
      resumed,
      { culpritIds: c.culprits, method: c.method, keyEvidenceId: keyEvId },
      t0 + 45_000,
    );
    expect(finB).toEqual(finA);
    if (!finA.ok || !finB.ok) throw new Error('Expected accuse success');
    expect(toSessionState(c, finB.session, t0 + 60_000)).toEqual(
      toSessionState(c, finA.session, t0 + 60_000),
    );
  });

  it('property test: scripted perfect play reaches PERFECT on 200 random cases across all twists', () => {
    const startedAt = 1_700_000_000_000;
    for (let i = 0; i < 200; i++) {
      const { date } = TWIST_DATES[i % TWIST_DATES.length]!;
      const c = generateCase({
        secret: `prop-200-seed-${i}`,
        subredditId: `t5_prop_${i % 5}`,
        subredditName: 'r/PropTest',
        date,
      });

      const { session, accuseResponse } = playScriptedPerfect(c, startedAt);
      expect(accuseResponse.correct).toBe(true);
      expect(accuseResponse.perfect).toBe(true);
      expect(accuseResponse.result?.outcome).toBe('PERFECT');
      expect(accuseResponse.result?.score).toBeGreaterThan(0);
      expect(session.credibility).toBe(3);
      expect(session.triesLeft).toBe(3);
    }
  });
});
