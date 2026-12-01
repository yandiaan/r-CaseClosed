import { describe, expect, it } from 'vitest';
import {
  getRequestContext,
  UnauthenticatedError,
} from '../../src/server/devvit/context';

describe('devvit/context', () => {
  it('returns userId, username, subredditId, and subredditName for authenticated context', () => {
    const ctx = getRequestContext({
      userId: 't2_detective1',
      username: 'sherlock_dev',
      subredditId: 't5_caseclosed',
      subredditName: 'CaseClosed',
    });

    expect(ctx).toEqual({
      userId: 't2_detective1',
      username: 'sherlock_dev',
      subredditId: 't5_caseclosed',
      subredditName: 'CaseClosed',
    });
  });

  it('allows undefined username when userId is present', () => {
    const ctx = getRequestContext({
      userId: 't2_detective2',
      username: undefined,
      subredditId: 't5_caseclosed',
      subredditName: 'CaseClosed',
    });

    expect(ctx.userId).toBe('t2_detective2');
    expect(ctx.username).toBeUndefined();
  });

  it('throws UnauthenticatedError when userId is missing or blank', () => {
    expect(() =>
      getRequestContext({
        userId: undefined,
        username: undefined,
        subredditId: 't5_caseclosed',
        subredditName: 'CaseClosed',
      }),
    ).toThrow(UnauthenticatedError);

    expect(() =>
      getRequestContext({
        userId: '   ',
        username: 'someone',
        subredditId: 't5_caseclosed',
        subredditName: 'CaseClosed',
      }),
    ).toThrow(UnauthenticatedError);
  });

  it('throws an Error when subreddit metadata is missing', () => {
    expect(() =>
      getRequestContext({
        userId: 't2_detective1',
        username: 'sherlock_dev',
        subredditId: '',
        subredditName: 'CaseClosed',
      }),
    ).toThrow(/missing subredditId or subredditName/);
  });
});
