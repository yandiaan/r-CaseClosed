import {
  redis as devvitRedis,
  type RedisClient,
  type SetOptions,
} from '@devvit/web/server';

export type RedisSetOptions = Pick<SetOptions, 'nx' | 'xx' | 'expiration'>;

/**
 * Minimal Redis interface needed by CaseClosed storage modules.
 * Mirrors `@devvit/redis` (`RedisClient`) method signatures so the Devvit adapter
 * is a thin pass-through and tests can swap in `MemoryRedis`.
 */
export interface RedisLike {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, options?: RedisSetOptions): Promise<string>;
  del(...keys: string[]): Promise<void>;
  exists(...keys: string[]): Promise<number>;
}

export function createDevvitRedisAdapter(
  client: RedisClient = devvitRedis,
): RedisLike {
  return {
    get: (key) => client.get(key),
    set: (key, value, options) => client.set(key, value, options),
    del: (...keys) => client.del(...keys),
    exists: (...keys) => client.exists(...keys),
  };
}
