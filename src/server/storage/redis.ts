import {
  redis as devvitRedis,
  type RedisClient,
  type SetOptions,
  type ZMember,
  type ZRangeOptions,
} from '@devvit/web/server';

export type RedisSetOptions = Pick<SetOptions, 'nx' | 'xx' | 'expiration'>;
export type RedisZMember = ZMember;
export type RedisZRangeOptions = ZRangeOptions;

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
  incrBy(key: string, value: number): Promise<number>;
  expire(key: string, seconds: number): Promise<void>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hMGet(key: string, fields: string[]): Promise<(string | null)[]>;
  hSet(key: string, fieldValues: { [field: string]: string }): Promise<number>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
  hGetAll(key: string): Promise<Record<string, string>>;
  zAdd(key: string, ...members: ZMember[]): Promise<number>;
  zRange(
    key: string,
    start: number | string,
    stop: number | string,
    options?: ZRangeOptions,
  ): Promise<{ member: string; score: number }[]>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zScore(key: string, member: string): Promise<number | undefined>;
  zIncrBy(key: string, member: string, value: number): Promise<number>;
  zCard(key: string): Promise<number>;
}

export function createDevvitRedisAdapter(
  client: RedisClient = devvitRedis,
): RedisLike {
  return {
    get: (key) => client.get(key),
    set: (key, value, options) => client.set(key, value, options),
    del: (...keys) => client.del(...keys),
    exists: (...keys) => client.exists(...keys),
    incrBy: (key, value) => client.incrBy(key, value),
    expire: (key, seconds) => client.expire(key, seconds),
    hGet: (key, field) => client.hGet(key, field),
    hMGet: (key, fields) => client.hMGet(key, fields),
    hSet: (key, fieldValues) => client.hSet(key, fieldValues),
    hIncrBy: (key, field, value) => client.hIncrBy(key, field, value),
    hGetAll: (key) => client.hGetAll(key),
    zAdd: (key, ...members) => client.zAdd(key, ...members),
    zRange: (key, start, stop, options) =>
      client.zRange(key, start, stop, options),
    zRank: (key, member) => client.zRank(key, member),
    zScore: (key, member) => client.zScore(key, member),
    zIncrBy: (key, member, value) => client.zIncrBy(key, member, value),
    zCard: (key) => client.zCard(key),
  };
}
