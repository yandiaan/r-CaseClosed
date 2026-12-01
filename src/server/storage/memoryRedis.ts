import { systemClock, type Clock } from './clock';
import type { RedisLike, RedisSetOptions } from './redis';

interface Entry {
  value: string;
  expiresAtMs?: number;
}

export interface MemoryRedisOptions {
  clock?: Clock;
}

/**
 * In-memory `RedisLike` implementation for unit tests.
 * Honors `nx`, `xx`, and `expiration` using an injectable `Clock`.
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

  async get(key: string): Promise<string | undefined> {
    const entry = this.getLiveEntry(key);
    await Promise.resolve();
    return entry?.value;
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
      expiresAtMs !== undefined ? { value, expiresAtMs } : { value };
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
}

export function createMemoryRedis(options?: MemoryRedisOptions): MemoryRedis {
  return new MemoryRedis(options);
}
