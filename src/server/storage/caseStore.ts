import { settings } from '@devvit/web/server';
import { generateCase } from '../core/caseGenerator';
import type { Case, GenerateCaseInput } from '../core/types';

export const SERVER_SECRET_SETTING = 'SERVER_SECRET';

export class MissingServerSecretError extends Error {
  readonly code = 'MISSING_SERVER_SECRET' as const;

  constructor(
    message = `Missing required Devvit app secret "${SERVER_SECRET_SETTING}". Configure it with "devvit settings set ${SERVER_SECRET_SETTING} <value>".`,
  ) {
    super(message);
    this.name = 'MissingServerSecretError';
  }
}

export interface GetCaseForInput {
  subredditId: string;
  subredditName: string;
  /** YYYY-MM-DD (UTC) */
  date: string;
}

export interface CaseStoreOptions {
  /** Secret provider; defaults to reading `SERVER_SECRET` from Devvit app settings. */
  getSecret?: () => Promise<string | undefined>;
  /** Case generator; defaults to `generateCase`. */
  generate?: (input: GenerateCaseInput) => Case;
}

export interface CaseStore {
  getCaseFor(input: GetCaseForInput): Promise<Case>;
  clear(): void;
  readonly size: number;
}

async function readDevvitServerSecret(): Promise<string | undefined> {
  const value = await settings.get<string>(SERVER_SECRET_SETTING);
  return typeof value === 'string' ? value : undefined;
}

function memoKey(subredditId: string, date: string): string {
  return `${subredditId}:${date}`;
}

/**
 * Per-process memoized case loader backed by `generateCase` and the Devvit
 * `SERVER_SECRET` app secret. Fails closed when the secret is missing or blank.
 */
export function createCaseStore(options: CaseStoreOptions = {}): CaseStore {
  const getSecret = options.getSecret ?? readDevvitServerSecret;
  const generate = options.generate ?? generateCase;
  const cache = new Map<string, Case>();

  return {
    async getCaseFor(input: GetCaseForInput): Promise<Case> {
      const cacheKey = memoKey(input.subredditId, input.date);
      const cached = cache.get(cacheKey);
      if (cached) {
        return cached;
      }

      const rawSecret = await getSecret();
      const secret = typeof rawSecret === 'string' ? rawSecret.trim() : '';
      if (secret.length === 0) {
        throw new MissingServerSecretError();
      }

      const generated = generate({
        secret,
        subredditId: input.subredditId,
        subredditName: input.subredditName,
        date: input.date,
      });

      cache.set(cacheKey, generated);
      return generated;
    },

    clear(): void {
      cache.clear();
    },

    get size(): number {
      return cache.size;
    },
  };
}

export const defaultCaseStore: CaseStore = createCaseStore();

export function getCaseFor(input: GetCaseForInput): Promise<Case> {
  return defaultCaseStore.getCaseFor(input);
}
