import { context } from '@devvit/web/server';

export class UnauthenticatedError extends Error {
  readonly code = 'UNAUTHENTICATED' as const;
  readonly status = 401 as const;

  constructor(
    message = 'Authentication required: missing userId in Devvit request context',
  ) {
    super(message);
    this.name = 'UnauthenticatedError';
  }
}

export interface RequestContext {
  userId: string;
  username: string | undefined;
  subredditId: string;
  subredditName: string;
}

export interface DevvitContextLike {
  readonly userId?: string | undefined;
  readonly username?: string | undefined;
  readonly subredditId?: string | undefined;
  readonly subredditName?: string | undefined;
}

/**
 * Extract the authenticated player and subreddit identity from `@devvit/web/server`
 * `context`. Throws `UnauthenticatedError` when no logged-in `userId` is present.
 */
export function getRequestContext(
  ctx: DevvitContextLike = context,
): RequestContext {
  const userId = ctx.userId?.trim();
  if (!userId) {
    throw new UnauthenticatedError();
  }

  const subredditId = ctx.subredditId?.trim();
  const subredditName = ctx.subredditName?.trim();
  if (!subredditId || !subredditName) {
    throw new Error(
      'Invalid Devvit request context: missing subredditId or subredditName',
    );
  }

  const username = ctx.username?.trim() || undefined;

  return {
    userId,
    username,
    subredditId,
    subredditName,
  };
}
