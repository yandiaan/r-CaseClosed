import type { Context } from 'hono';
import type { SessionRecord } from '../core/engine';
import {
  UnauthenticatedError,
  type RequestContext,
} from '../devvit/context';
import type { CaseStore } from '../storage/caseStore';
import type { Clock } from '../storage/clock';
import type { SessionStore } from '../storage/sessionStore';
import { apiError } from './errors';

export interface RouteServices {
  getContext: () => RequestContext | Promise<RequestContext>;
  clock: Clock;
  caseStore: CaseStore;
  sessionStore: SessionStore<SessionRecord>;
}

export type AuthResolution =
  | { ok: true; ctx: RequestContext }
  | { ok: false; response: Response };

export async function resolveAuthContext(
  c: Context,
  services: RouteServices,
): Promise<AuthResolution> {
  try {
    const ctx = await services.getContext();
    return { ok: true, ctx };
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return {
        ok: false,
        response: apiError(c, 'UNAUTHORIZED', err.message, 401),
      };
    }
    throw err;
  }
}
