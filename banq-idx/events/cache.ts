import type { ethers } from "ethers";

export type CacheGroupDescriptor = {
  key: string;
  addresses: readonly string[];
  topics: readonly string[];
};

export type EventChunkCacheOptions = {
  max_blocks?: number;
  max_logs?: number;
  max_signatures?: number;
};

export type CachedLogSlice = {
  from: number;
  to: number;
  logs: ethers.Log[];
};

type CacheSegment = {
  from: number;
  to: number;
  logs: ethers.Log[];
};

type CacheTrack = {
  segments: CacheSegment[];
};

const DEFAULT_MAX_BLOCKS = 1_000_000;
const DEFAULT_MAX_LOGS = 50_000;
const DEFAULT_MAX_SIGNATURES = 32;

function positive_integer(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.floor(value);
}

function block_of(log: ethers.Log): number {
  return Number(log.blockNumber);
}

function log_key(log: ethers.Log): string {
  const block_hash = (log as unknown as { blockHash?: string }).blockHash ??
    "";
  return `${block_hash}:${log.transactionHash}:${Number(log.index ?? 0)}:${
    String(log.address).toLowerCase()
  }`;
}

function dedupe_logs(logs: readonly ethers.Log[]): ethers.Log[] {
  if (logs.length <= 1) return [...logs];
  const unique = new Map<string, ethers.Log>();
  for (const log of logs) unique.set(log_key(log), log);
  return [...unique.values()];
}

function logs_in_range(
  logs: readonly ethers.Log[],
  from: number,
  to: number,
): ethers.Log[] {
  if (logs.length === 0) return [];
  return logs.filter((log) => {
    const block = block_of(log);
    return block >= from && block <= to;
  });
}

/**
 * Canonical cache key for the exact fetch requests made by a scan.
 *
 * The key describes groups, addresses and topics only. Decoding and query
 * acceptance (user/token filters, ordering, limits) stay in the scan path so
 * cached raw logs can be reused by any query with the same fetch shape.
 */
export function cache_signature(
  groups: readonly CacheGroupDescriptor[],
): string {
  const normalized = groups
    .map((group) => ({
      key: group.key,
      addresses: [
        ...new Set(
          group.addresses.map((address) => address.toLowerCase()),
        ),
      ].sort(),
      topics: [...new Set(group.topics.map((topic) => topic.toLowerCase()))]
        .sort(),
    }))
    .map((group) => JSON.stringify(group))
    .sort();
  return `v1:${normalized.join("|")}`;
}

/**
 * In-memory raw-log cache keyed by scan signature and absolute block
 * intervals. Only complete fetched chunks should be inserted; callers are
 * responsible for clipping to confirmed blocks.
 */
export class EventChunkCache {
  readonly #max_blocks: number;
  readonly #max_logs: number;
  readonly #max_signatures: number;
  readonly #tracks = new Map<string, CacheTrack>();

  constructor(options: EventChunkCacheOptions = {}) {
    this.#max_blocks = positive_integer(
      options.max_blocks,
      DEFAULT_MAX_BLOCKS,
    );
    this.#max_logs = positive_integer(options.max_logs, DEFAULT_MAX_LOGS);
    this.#max_signatures = positive_integer(
      options.max_signatures,
      DEFAULT_MAX_SIGNATURES,
    );
  }

  signature(groups: readonly CacheGroupDescriptor[]): string {
    return cache_signature(groups);
  }

  clear(): void {
    this.#tracks.clear();
  }

  /**
   * Return a cached slice starting at `block` inside a covered segment, in
   * the scan direction, clipped to `[min_block, max_block]`.
   */
  slice_from(
    key: string,
    block: number,
    direction: "asc" | "desc",
    min_block: number,
    max_block: number,
  ): CachedLogSlice | null {
    const track = this.#tracks.get(key);
    if (track === undefined) return null;
    let found: CacheSegment | undefined;
    for (const segment of track.segments) {
      if (segment.from <= block && block <= segment.to) {
        found = segment;
        break;
      }
      if (segment.from > block) break;
    }
    if (found === undefined) return null;
    this.#touch(key, track);
    const from = direction === "desc"
      ? Math.max(found.from, min_block)
      : Math.max(found.from, block, min_block);
    const to = direction === "desc"
      ? Math.min(found.to, block, max_block)
      : Math.min(found.to, max_block);
    if (from > to) return null;
    return {
      from,
      to,
      logs: logs_in_range(found.logs, from, to),
    };
  }

  /**
   * For a descending scan, return the upper edge of the nearest covered
   * segment strictly below `cursor` that intersects `[min_block, cursor - 1]`.
   */
  boundary_below(
    key: string,
    cursor: number,
    min_block: number,
  ): number | null {
    const track = this.#tracks.get(key);
    if (track === undefined) return null;
    let boundary: number | null = null;
    for (const segment of track.segments) {
      if (segment.to < cursor && segment.to >= min_block) {
        boundary = boundary === null
          ? segment.to
          : Math.max(boundary, segment.to);
      }
    }
    if (boundary === null) return null;
    this.#touch(key, track);
    return boundary;
  }

  /**
   * For an ascending scan, return the lower edge of the nearest covered
   * segment strictly above `cursor` that intersects `[cursor + 1, max_block]`.
   */
  boundary_above(
    key: string,
    cursor: number,
    max_block: number,
  ): number | null {
    const track = this.#tracks.get(key);
    if (track === undefined) return null;
    let boundary: number | null = null;
    for (const segment of track.segments) {
      if (segment.from > cursor && segment.from <= max_block) {
        boundary = boundary === null
          ? segment.from
          : Math.min(boundary, segment.from);
      }
    }
    if (boundary === null) return null;
    this.#touch(key, track);
    return boundary;
  }

  put(
    key: string,
    from: number,
    to: number,
    logs: readonly ethers.Log[],
  ): void {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) return;
    const width = to - from + 1;
    if (width > this.#max_blocks) return;
    const stored = dedupe_logs(logs_in_range(logs, from, to));
    if (stored.length > this.#max_logs) return;

    let track = this.#tracks.get(key);
    if (track === undefined) {
      while (this.#tracks.size >= this.#max_signatures) {
        const oldest = this.#tracks.keys().next().value;
        if (oldest === undefined) break;
        this.#tracks.delete(oldest);
      }
      track = { segments: [] };
      this.#tracks.set(key, track);
    } else {
      this.#touch(key, track);
    }

    const next: CacheSegment[] = [];
    for (const segment of track.segments) {
      if (segment.to < from || segment.from > to) {
        next.push(segment);
        continue;
      }
      if (segment.from < from) {
        const left_to = from - 1;
        next.push({
          from: segment.from,
          to: left_to,
          logs: logs_in_range(segment.logs, segment.from, left_to),
        });
      }
      if (segment.to > to) {
        const right_from = to + 1;
        next.push({
          from: right_from,
          to: segment.to,
          logs: logs_in_range(segment.logs, right_from, segment.to),
        });
      }
    }
    next.push({ from, to, logs: stored });
    next.sort((a, b) => a.from - b.from);

    const merged: CacheSegment[] = [];
    for (const segment of next) {
      const previous = merged[merged.length - 1];
      if (previous !== undefined && previous.to + 1 >= segment.from) {
        previous.to = Math.max(previous.to, segment.to);
        previous.logs = dedupe_logs([...previous.logs, ...segment.logs]);
      } else {
        merged.push(segment);
      }
    }
    track.segments = merged;
    this.#touch(key, track);
    this.#enforce_limits();
  }

  #touch(key: string, track: CacheTrack): void {
    this.#tracks.delete(key);
    this.#tracks.set(key, track);
  }

  #enforce_limits(): void {
    while (true) {
      let total_blocks = 0;
      let total_logs = 0;
      for (const track of this.#tracks.values()) {
        for (const segment of track.segments) {
          total_blocks += segment.to - segment.from + 1;
          total_logs += segment.logs.length;
        }
      }
      if (
        total_blocks <= this.#max_blocks && total_logs <= this.#max_logs
      ) {
        return;
      }
      if (this.#tracks.size > 1) {
        const oldest = this.#tracks.keys().next().value;
        if (oldest !== undefined) {
          this.#tracks.delete(oldest);
          continue;
        }
      }
      const key = this.#tracks.keys().next().value;
      if (key === undefined) return;
      const track = this.#tracks.get(key)!;
      if (track.segments.length === 0) {
        this.#tracks.delete(key);
        return;
      }
      track.segments.shift();
      if (track.segments.length === 0) this.#tracks.delete(key);
    }
  }
}
