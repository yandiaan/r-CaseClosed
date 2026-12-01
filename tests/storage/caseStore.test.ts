import { describe, expect, it, vi } from 'vitest';
import { generateCase } from '../../src/server/core/caseGenerator';
import {
  createCaseStore,
  MissingServerSecretError,
} from '../../src/server/storage/caseStore';

describe('storage/caseStore', () => {
  it('generates deterministic cases for the same secret, subredditId, and date', async () => {
    const storeA = createCaseStore({
      getSecret: async () => 'super-secret-seed-v1',
    });
    const storeB = createCaseStore({
      getSecret: async () => 'super-secret-seed-v1',
    });

    const input = {
      subredditId: 't5_caseclosed',
      subredditName: 'r/CaseClosed',
      date: '2026-12-01',
    };

    const caseA = await storeA.getCaseFor(input);
    const caseB = await storeB.getCaseFor(input);
    expect(caseA).toEqual(caseB);

    // Different date yields a different case
    const nextDay = await storeA.getCaseFor({ ...input, date: '2026-12-02' });
    expect(nextDay.date).toBe('2026-12-02');
    expect(nextDay.caseNo).not.toBe(caseA.caseNo);

    // Different subredditId yields a different case
    const otherSub = await storeA.getCaseFor({
      subredditId: 't5_other',
      subredditName: 'r/OtherSub',
      date: '2026-12-01',
    });
    expect(otherSub.subredditId).toBe('t5_other');
    expect(otherSub.culprits).toBeDefined();
    expect(otherSub.truth).not.toEqual(caseA.truth);
  });

  it('memoizes generated cases per process keyed by subredditId + date', async () => {
    const getSecret = vi.fn(async () => 'memo-secret');
    const generateSpy = vi.fn(generateCase);
    const store = createCaseStore({ getSecret, generate: generateSpy });

    const input = {
      subredditId: 't5_memo',
      subredditName: 'r/Memo',
      date: '2026-12-03',
    };

    const first = await store.getCaseFor(input);
    const second = await store.getCaseFor(input);

    expect(second).toBe(first);
    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(getSecret).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(1);

    // Different date triggers a new generation
    await store.getCaseFor({ ...input, date: '2026-12-04' });
    expect(generateSpy).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(2);
  });

  it('fails closed with MissingServerSecretError when SERVER_SECRET is missing or blank', async () => {
    const missingStore = createCaseStore({
      getSecret: async () => undefined,
    });
    await expect(
      missingStore.getCaseFor({
        subredditId: 't5_test',
        subredditName: 'r/Test',
        date: '2026-12-01',
      }),
    ).rejects.toThrow(MissingServerSecretError);
    expect(missingStore.size).toBe(0);

    const blankStore = createCaseStore({
      getSecret: async () => '   ',
    });
    await expect(
      blankStore.getCaseFor({
        subredditId: 't5_test',
        subredditName: 'r/Test',
        date: '2026-12-01',
      }),
    ).rejects.toThrow(MissingServerSecretError);
    expect(blankStore.size).toBe(0);
  });
});
