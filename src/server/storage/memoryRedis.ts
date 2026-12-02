import { systemClock, type Clock } from './clock';
import type {
  RedisLike,
  RedisSetOptions,
  RedisZMember,
  RedisZRangeOptions,
} from './redis';

type Entry =
  | { kind: 'string'; value: string; expiresAtMs?: number }
  | { kind: 'hash'; fields: Map<string, string>; expiresAtMs?: number }
  | { kind: 'zset'; members: Map<string, number>; expiresAtMs?: number };

export interface MemoryRedisOptions {
  clock?: Clock;
}

function wrongTypeError(): Error {
  return new Error('WRONGTYPE Operation against a key holding the wrong kind of value');
}

function parseStrictInt(raw: string): number {
  if (!/^-?\d+$/.test(raw)) {
    throw new Error('ERR value is not an integer or out of range');
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num)) {
    throw new Error('ERR value is not an integer or out of range');
  }
  return num;
}

function parseScoreBound(bound: number | string): { value: number; exclusive: boolean } {
  if (typeof bound === 'number') {
    if (Number.isNaN(bound)) {
      throw new RangeError('Invalid zRange score bound: NaN');
    }
    return { value: bound, exclusive: false };
  }
  const trimmed = bound.trim();
  const exclusive = trimmed.startsWith('(');
  const raw = exclusive ? trimmed.slice(1) : trimmed;
  if (raw === '-inf') return { value: Number.NEGATIVE_INFINITY, exclusive };
  if (raw === '+inf' || raw === 'inf') return { value: Number.POSITIVE_INFINITY, exclusive };
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) {
    throw new RangeError(`Invalid zRange score bound: ${bound}`);
  }
  return { value: parsed, exclusive };
}

function sortedZSetEntries(members: Map<string, number>): { member: string; score: number }[] {
  return Array.from(members.entries())
    .map(([member, score]) => ({ member, score }))
    .sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.member < b.member) return -1;
      if (a.member > b.member) return 1;
      return 0;
    });
}

/**
 * In-memory `RedisLike` implementation for unit tests.
 * Honors `nx`, `xx`, `expiration`, hashes, and sorted sets using an injectable `Clock`.
 */
export class MemoryRedis implements RedisLike {
  private readonly store = new Map<string, Entry>();
  private readonly clock: Clock;
  private writes = 0;

  constructor(options: MemoryRedisOptions = {}) {
    this.clock = options.clock ?? systemClock;
  }

  /** Number of writes that actually mutated the store (useful for asserting NX races). */
  get writeCount(): number {
    return this.writes;
  }

  /** Inspect stored expiration timestamp (ms) for a live key, or undefined if none/missing. */
  peekExpirationMs(key: string): number | undefined {
    const entry = this.getLiveEntry(key);
    return entry?.expiresAtMs;
  }

  clear(): void {
    this.store.clear();
    this.writes = 0;
  }

  private getLiveEntry(key: string): Entry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAtMs !== undefined && this.clock.now() >= entry.expiresAtMs) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  private getOrCreateHash(key: string): Map<string, string> {
    const existing = this.getLiveEntry(key);
    if (!existing) {
      const fields = new Map<string, string>();
      this.store.set(key, { kind: 'hash', fields });
      return fields;
    }
    if (existing.kind !== 'hash') {
      throw wrongTypeError();
    }
    return existing.fields;
  }

  private getOrCreateZSet(key: string): Map<string, number> {
    const existing = this.getLiveEntry(key);
    if (!existing) {
      const members = new Map<string, number>();
      this.store.set(key, { kind: 'zset', members });
      return members;
    }
    if (existing.kind !== 'zset') {
      throw wrongTypeError();
    }
    return existing.members;
  }

  async get(key: string): Promise<string | undefined> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    if (!entry) return undefined;
    if (entry.kind !== 'string') {
      throw wrongTypeError();
    }
    return entry.value;
  }

  async set(
    key: string,
    value: string,
    options?: RedisSetOptions,
  ): Promise<string> {
    if (options?.nx && options?.xx) {
      throw new Error('Invalid Redis SET options: nx and xx cannot both be true');
    }

    // Perform existence check + write synchronously so concurrent calls observe
    // atomic SET NX semantics (matching Redis), then yield a microtask.
    const existing = this.getLiveEntry(key);

    if (options?.nx && existing !== undefined) {
      await Promise.resolve();
      return '';
    }
    if (options?.xx && existing === undefined) {
      await Promise.resolve();
      return '';
    }

    const expiresAtMs = options?.expiration?.getTime();
    if (expiresAtMs !== undefined && Number.isNaN(expiresAtMs)) {
      throw new RangeError('Invalid expiration Date');
    }

    const nextEntry: Entry =
      expiresAtMs !== undefined
        ? { kind: 'string', value, expiresAtMs }
        : { kind: 'string', value };
    this.store.set(key, nextEntry);
    this.writes += 1;

    await Promise.resolve();
    return 'OK';
  }

  async del(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.store.delete(key);
    }
    await Promise.resolve();
  }

  async exists(...keys: string[]): Promise<number> {
    let count = 0;
    for (const key of keys) {
      if (this.getLiveEntry(key) !== undefined) {
        count += 1;
      }
    }
    await Promise.resolve();
    return count;
  }

  async incrBy(key: string, value: number): Promise<number> {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`incrBy value must be a safe integer, got ${value}`);
    }
    const existing = this.getLiveEntry(key);
    let current = 0;
    let expiresAtMs: number | undefined;
    if (existing) {
      if (existing.kind !== 'string') {
        throw wrongTypeError();
      }
      current = parseStrictInt(existing.value);
      expiresAtMs = existing.expiresAtMs;
    }
    const next = current + value;
    if (!Number.isSafeInteger(next)) {
      throw new Error('ERR increment or decrement would overflow');
    }
    this.store.set(
      key,
      expiresAtMs !== undefined
        ? { kind: 'string', value: String(next), expiresAtMs }
        : { kind: 'string', value: String(next) },
    );
    this.writes += 1;
    await Promise.resolve();
    return next;
  }

  async expire(key: string, seconds: number): Promise<void> {
    if (!Number.isFinite(seconds)) {
      throw new RangeError(`expire seconds must be finite, got ${seconds}`);
    }
    const entry = this.getLiveEntry(key);
    if (entry) {
      if (seconds <= 0) {
        this.store.delete(key);
      } else {
        entry.expiresAtMs = this.clock.now() + Math.floor(seconds) * 1000;
      }
    }
    await Promise.resolve();
  }

  async hGet(key: string, field: string): Promise<string | undefined> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    if (!entry) return undefined;
    if (entry.kind !== 'hash') {
      throw wrongTypeError();
    }
    return entry.fields.get(field);
  }

  async hMGet(key: string, fields: string[]): Promise<(string | null)[]> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    if (!entry) {
      return fields.map(() => null);
    }
    if (entry.kind !== 'hash') {
      throw wrongTypeError();
    }
    return fields.map((field) => {
      const value = entry.fields.get(field);
      return value === undefined || value === '' ? null : value;
    });
  }

  async hSet(
    key: string,
    fieldValues: { [field: string]: string },
  ): Promise<number> {
    const fields = this.getOrCreateHash(key);
    const entries = Object.entries(fieldValues);
    let added = 0;
    for (const [field, value] of entries) {
      if (!fields.has(field)) {
        added += 1;
      }
      fields.set(field, value);
    }
    if (entries.length > 0) {
      this.writes += 1;
    }
    await Promise.resolve();
    return added;
  }

  async hIncrBy(key: string, field: string, value: number): Promise<number> {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`hIncrBy value must be a safe integer, got ${value}`);
    }
    const fields = this.getOrCreateHash(key);
    const raw = fields.get(field);
    const current = raw === undefined ? 0 : parseStrictInt(raw);
    const next = current + value;
    if (!Number.isSafeInteger(next)) {
      throw new Error('ERR increment or decrement would overflow');
    }
    fields.set(field, String(next));
    this.writes += 1;
    await Promise.resolve();
    return next;
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    if (!entry) return {};
    if (entry.kind !== 'hash') {
      throw wrongTypeError();
    }
    const result: Record<string, string> = {};
    for (const [field, value] of entry.fields.entries()) {
      result[field] = value;
    }
    return result;
  }

  async zAdd(key: string, ...members: RedisZMember[]): Promise<number> {
    const zset = this.getOrCreateZSet(key);
    let added = 0;
    for (const { member, score } of members) {
      if (!Number.isFinite(score)) {
        throw new RangeError(`zAdd score must be finite, got ${score}`);
      }
      if (!zset.has(member)) {
        added += 1;
      }
      zset.set(member, score);
    }
    if (members.length > 0) {
      this.writes += 1;
    }
    await Promise.resolve();
    return added;
  }

  async zRange(
    key: string,
    start: number | string,
    stop: number | string,
    options?: RedisZRangeOptions,
  ): Promise<{ member: string; score: number }[]> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    if (!entry) return [];
    if (entry.kind !== 'zset') {
      throw wrongTypeError();
    }

    const sorted = sortedZSetEntries(entry.members);
    const by = options?.by ?? 'rank';

    if (by === 'lex') {
      throw new Error('MemoryRedis zRange by lex is not implemented');
    }

    if (by === 'score') {
      const minBound = parseScoreBound(start);
      const maxBound = parseScoreBound(stop);
      let filtered = sorted.filter((item) => {
        const aboveMin = minBound.exclusive
          ? item.score > minBound.value
          : item.score >= minBound.value;
        const belowMax = maxBound.exclusive
          ? item.score < maxBound.value
          : item.score <= maxBound.value;
        return aboveMin && belowMax;
      });
      if (options?.reverse) {
        filtered = filtered.reverse();
      }
      if (options?.limit) {
        const offset = Math.max(0, options.limit.offset);
        const count = Math.max(0, options.limit.count);
        filtered = filtered.slice(offset, offset + count);
      }
      return filtered;
    }

    if (options?.limit) {
      throw new Error(
        `zRange parsing error: 'limit' only allowed when 'options.by' is 'lex' or 'score'`,
      );
    }

    const ordered = options?.reverse ? [...sorted].reverse() : sorted;
    const len = ordered.length;
    let startIdx = Number(start);
    let stopIdx = Number(stop);
    if (!Number.isInteger(startIdx) || !Number.isInteger(stopIdx)) {
      throw new RangeError(`Invalid zRange rank indices: ${start}, ${stop}`);
    }

    if (startIdx < 0) startIdx = len + startIdx;
    if (stopIdx < 0) stopIdx = len + stopIdx;
    if (startIdx < 0) startIdx = 0;
    if (stopIdx >= len) stopIdx = len - 1;
    if (startIdx > stopIdx || startIdx >= len || stopIdx < 0) {
      return [];
    }

    return ordered.slice(startIdx, stopIdx + 1);
  }

  async zRank(key: string, member: string): Promise<number | undefined> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    if (!entry) return undefined;
    if (entry.kind !== 'zset') {
      throw wrongTypeError();
    }
    if (!entry.members.has(member)) {
      return undefined;
    }
    const sorted = sortedZSetEntries(entry.members);
    const idx = sorted.findIndex((item) => item.member === member);
    return idx >= 0 ? idx : undefined;
  }

  async zScore(key: string, member: string): Promise<number | undefined> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    if (!entry) return undefined;
    if (entry.kind !== 'zset') {
      throw wrongTypeError();
    }
    return entry.members.get(member);
  }

  async zIncrBy(key: string, member: string, value: number): Promise<number> {
    if (!Number.isFinite(value)) {
      throw new RangeError(`zIncrBy value must be finite, got ${value}`);
    }
    const zset = this.getOrCreateZSet(key);
    const next = (zset.get(member) ?? 0) + value;
    zset.set(member, next);
    this.writes += 1;
    await Promise.resolve();
    return next;
  }

  async zCard(key: string): Promise<number> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    if (!entry) return 0;
    if (entry.kind !== 'zset') {
      throw wrongTypeError();
    }
    return entry.members.size;
  }
}

export function createMemoryRedis(options?: MemoryRedisOptions): MemoryRedis {
  return new MemoryRedis(options);
}
