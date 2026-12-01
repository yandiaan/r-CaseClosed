import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiErrorCode, ApiErrorResponse } from '../../shared/types/api';

const ERROR_STATUS_MAP: Record<ApiErrorCode, ContentfulStatusCode> = {
  UNAUTHORIZED: 401,
  BAD_REQUEST: 400,
  INVALID_CULPRIT_COUNT: 400,
  NOT_FOUND: 404,
  CASE_ALREADY_FINISHED: 409,
  CASE_EXPIRED: 409,
  INVALID_ACTION_ORDER: 409,
  ALREADY_REFUTED: 409,
  DUPLICATE_ACCUSATION: 409,
  CASE_NOT_FINISHED: 409,
  ALREADY_SHARED: 409,
  NO_CREDIBILITY: 423,
  NO_TRIES_LEFT: 423,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

export function errorStatusForCode(code: ApiErrorCode): ContentfulStatusCode {
  return ERROR_STATUS_MAP[code];
}

export function apiError(
  c: Context,
  code: ApiErrorCode,
  message: string,
  status?: ContentfulStatusCode,
): Response {
  const body: ApiErrorResponse = {
    v: 1,
    error: {
      code,
      message,
    },
  };
  return c.json(body, status ?? errorStatusForCode(code));
}
