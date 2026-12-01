import type { Context } from 'hono';
import type {
  AccuseRequest,
  AskRequest,
  CaseMethod,
  InspectRequest,
  LanguageCode,
  LeaderboardScope,
  RefuteRequest,
  SettingsRequest,
  ShareRequest,
  TimeSlot,
} from '../../shared/types/api';

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string };

const VALID_SLOTS = new Set<string>(['01:00', '02:00', '03:00', '04:00']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function checkExactKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
): string | null {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      return `Unknown field "${key}".`;
    }
  }
  for (const key of allowed) {
    if (!(key in obj)) {
      return `Missing required field "${key}".`;
    }
  }
  return null;
}

export async function parseJsonBody(
  c: Context,
): Promise<ValidationResult<Record<string, unknown>>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, message: 'Request body must be valid JSON.' };
  }

  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Request body must be a JSON object.' };
  }

  return { ok: true, data: raw };
}

export function validateInspectBody(
  obj: Record<string, unknown>,
): ValidationResult<InspectRequest> {
  const keyErr = checkExactKeys(obj, ['objectId']);
  if (keyErr) {
    return { ok: false, message: keyErr };
  }
  if (!isNonEmptyString(obj.objectId)) {
    return { ok: false, message: 'Field "objectId" must be a non-empty string.' };
  }
  return { ok: true, data: { objectId: obj.objectId } };
}

export function validateAskBody(
  obj: Record<string, unknown>,
): ValidationResult<AskRequest> {
  const keyErr = checkExactKeys(obj, ['suspectId']);
  if (keyErr) {
    return { ok: false, message: keyErr };
  }
  if (!isNonEmptyString(obj.suspectId)) {
    return { ok: false, message: 'Field "suspectId" must be a non-empty string.' };
  }
  return { ok: true, data: { suspectId: obj.suspectId } };
}

export function validateRefuteBody(
  obj: Record<string, unknown>,
): ValidationResult<RefuteRequest> {
  const keyErr = checkExactKeys(obj, ['statementId', 'evidenceId']);
  if (keyErr) {
    return { ok: false, message: keyErr };
  }
  if (!isNonEmptyString(obj.statementId)) {
    return {
      ok: false,
      message: 'Field "statementId" must be a non-empty string.',
    };
  }
  if (!isNonEmptyString(obj.evidenceId)) {
    return {
      ok: false,
      message: 'Field "evidenceId" must be a non-empty string.',
    };
  }
  return {
    ok: true,
    data: {
      statementId: obj.statementId,
      evidenceId: obj.evidenceId,
    },
  };
}

function validateCaseMethod(
  value: unknown,
): ValidationResult<CaseMethod | null> {
  if (value === null) {
    return { ok: true, data: null };
  }
  if (!isPlainObject(value)) {
    return {
      ok: false,
      message: 'Field "method" must be null or an object with "room" and "slot".',
    };
  }
  const keyErr = checkExactKeys(value, ['room', 'slot']);
  if (keyErr) {
    return { ok: false, message: `Invalid "method": ${keyErr}` };
  }
  if (!isNonEmptyString(value.room)) {
    return { ok: false, message: 'Field "method.room" must be a non-empty string.' };
  }
  if (typeof value.slot !== 'string' || !VALID_SLOTS.has(value.slot)) {
    return {
      ok: false,
      message: 'Field "method.slot" must be one of "01:00", "02:00", "03:00", "04:00".',
    };
  }
  return {
    ok: true,
    data: {
      room: value.room,
      slot: value.slot as TimeSlot,
    },
  };
}

export function validateAccuseBody(
  obj: Record<string, unknown>,
): ValidationResult<AccuseRequest> {
  const keyErr = checkExactKeys(obj, ['culpritIds', 'method', 'keyEvidenceId']);
  if (keyErr) {
    return { ok: false, message: keyErr };
  }

  if (!Array.isArray(obj.culpritIds)) {
    return { ok: false, message: 'Field "culpritIds" must be an array of strings.' };
  }
  const culpritIds: string[] = [];
  for (const id of obj.culpritIds) {
    if (!isNonEmptyString(id)) {
      return {
        ok: false,
        message: 'Every entry in "culpritIds" must be a non-empty string.',
      };
    }
    culpritIds.push(id);
  }

  const methodResult = validateCaseMethod(obj.method);
  if (!methodResult.ok) {
    return methodResult;
  }

  if (obj.keyEvidenceId !== null && !isNonEmptyString(obj.keyEvidenceId)) {
    return {
      ok: false,
      message: 'Field "keyEvidenceId" must be null or a non-empty string.',
    };
  }

  return {
    ok: true,
    data: {
      culpritIds,
      method: methodResult.data,
      keyEvidenceId: obj.keyEvidenceId,
    },
  };
}

export function validateSettingsBody(
  obj: Record<string, unknown>,
): ValidationResult<SettingsRequest> {
  const keyErr = checkExactKeys(obj, ['lang', 'flairOptIn']);
  if (keyErr) {
    return { ok: false, message: keyErr };
  }

  let lang: LanguageCode | null;
  if (obj.lang === null) {
    lang = null;
  } else if (obj.lang === 'en' || obj.lang === 'id') {
    lang = obj.lang;
  } else {
    return {
      ok: false,
      message: 'Field "lang" must be null, "en", or "id".',
    };
  }

  let flairOptIn: boolean | null;
  if (obj.flairOptIn === null) {
    flairOptIn = null;
  } else if (typeof obj.flairOptIn === 'boolean') {
    flairOptIn = obj.flairOptIn;
  } else {
    return {
      ok: false,
      message: 'Field "flairOptIn" must be null or a boolean.',
    };
  }

  return {
    ok: true,
    data: { lang, flairOptIn },
  };
}

export function validateShareBody(
  obj: Record<string, unknown>,
): ValidationResult<ShareRequest> {
  const keyErr = checkExactKeys(obj, []);
  if (keyErr) {
    return { ok: false, message: keyErr };
  }
  return { ok: true, data: {} };
}

export function validateLeaderboardScope(
  scope: string | undefined,
): ValidationResult<LeaderboardScope> {
  if (scope !== 'day' && scope !== 'week') {
    return {
      ok: false,
      message: 'Query parameter "scope" must be "day" or "week".',
    };
  }
  return { ok: true, data: scope };
}
