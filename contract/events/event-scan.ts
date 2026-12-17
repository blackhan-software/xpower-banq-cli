import type { ethers } from "ethers";

import type {
  DecodedEvent,
  EventDecodeOutcome,
  EventFamily,
} from "./event-catalogue.ts";
import { shrink_chunk } from "../scan/log-scan.ts";

export type ScanDirection = "asc" | "desc";

export type ScanPosition = {
  block: number;
  /** Skip logs at or after this index in `block` for descending scans. */
  after_log?: number;
};

/** Maximum addresses sent in a single `eth_getLogs` request. */
export const MAX_GETLOGS_ADDRESSES = 10;

/** RPC errors reporting an address-count limit for `eth_getLogs`. */
export const ADDRESS_LIMIT_RE =
  /maximum of \d+ addresses|too many addresses|address(?:es)? limit/i;

export type EventScanGroup = {
  key: string;
  addresses: string[];
  family: EventFamily;
  topics: string[];
  decode: (log: ethers.Log) => EventDecodeOutcome;
  accept: (event: DecodedEvent) => boolean;
};

export type EventScanOptions = {
  provider: ethers.AbstractProvider;
  groups: EventScanGroup[];
  from_block: number;
  to_block: number;
  direction: ScanDirection;
  start: ScanPosition;
  limit: number;
  chunk_blocks?: number;
  chunk_blocks_max?: number;
  chunk_target_ms?: number;
  chunk_tuner?: ChunkTuner;
  max_blocks?: number;
  deadline_ms?: number;
  request_timeout_ms?: number;
  now?: () => number;
};

const MIN_REQUEST_DEADLINE_MS = 5;
const DEFAULT_TARGET_REQUEST_MS = 2_000;
const DEFAULT_MAX_CHUNK_BLOCKS = 10_000;

export type ChunkTunerOptions = {
  initial_blocks?: number;
  max_blocks?: number;
  target_ms?: number;
};

/**
 * Learns a request-friendly `eth_getLogs` chunk size from observed latency.
 * It is a small scalar state object meant to be shared across scans/pages.
 */
export class ChunkTuner {
  #chunk: number;
  #ceiling: number;
  readonly #target_ms: number;
  #ms_per_block: number | null = null;
  #fast_streak = 0;

  constructor(options: ChunkTunerOptions = {}) {
    const initial = Math.max(
      1,
      Math.floor(options.initial_blocks ?? 2_000),
    );
    const max = options.max_blocks === undefined
      ? Math.max(initial, DEFAULT_MAX_CHUNK_BLOCKS)
      : Math.max(initial, Math.floor(options.max_blocks));
    this.#chunk = initial;
    this.#ceiling = max;
    this.#target_ms = Math.max(
      1,
      options.target_ms ?? DEFAULT_TARGET_REQUEST_MS,
    );
  }

  get current(): number {
    return this.#chunk;
  }

  get ms_per_block(): number | null {
    return this.#ms_per_block;
  }

  next_width(blocks_left: number, deadline_left_ms: number): number {
    if (blocks_left <= 0) return 0;
    if (Number.isFinite(deadline_left_ms) && deadline_left_ms <= 0) return 0;
    let width = Math.max(1, Math.min(this.#chunk, Math.floor(blocks_left)));
    if (Number.isFinite(deadline_left_ms)) {
      if (deadline_left_ms < MIN_REQUEST_DEADLINE_MS) return 0;
      if (this.#ms_per_block !== null && this.#ms_per_block > 0) {
        const budget_ms = Math.min(
          this.#target_ms,
          deadline_left_ms * 0.75,
        );
        const fit = Math.floor(budget_ms / this.#ms_per_block);
        width = fit >= 1 ? Math.min(width, fit) : 1;
      }
    }
    return Math.max(1, width);
  }

  record_success(
    blocks: number,
    elapsed_ms: number,
    width: number,
    full_width: boolean,
  ): void {
    const count = Math.max(1, blocks);
    const sample = Math.max(0, elapsed_ms) / count;
    this.#ms_per_block = this.#ms_per_block === null
      ? sample
      : this.#ms_per_block * 0.6 + sample * 0.4;
    if (elapsed_ms > this.#target_ms) {
      const next = Math.max(
        1,
        Math.min(
          this.#chunk,
          Math.floor(width * this.#target_ms / elapsed_ms),
        ),
      );
      this.#chunk = next;
      this.#fast_streak = 0;
      return;
    }
    if (full_width && elapsed_ms * 2 <= this.#target_ms) {
      this.#fast_streak++;
      if (this.#fast_streak >= 2) {
        this.#chunk = Math.min(
          this.#ceiling,
          Math.max(this.#chunk + 1, Math.floor(this.#chunk * 1.5)),
        );
        this.#fast_streak = 0;
      }
      return;
    }
    this.#fast_streak = 0;
  }

  record_timeout(width: number, timeout_ms: number): void {
    const count = Math.max(1, width);
    this.#chunk = Math.max(
      1,
      Math.floor(Math.min(this.#chunk, count) / 2),
    );
    this.#fast_streak = 0;
    if (Number.isFinite(timeout_ms) && timeout_ms > 0) {
      const sample = timeout_ms / count;
      this.#ms_per_block = this.#ms_per_block === null
        ? sample
        : Math.max(this.#ms_per_block, sample);
    }
  }

  record_range_shrink(next: number): void {
    const limit = Math.max(1, Math.floor(next));
    this.#chunk = Math.min(this.#chunk, limit);
    this.#ceiling = Math.min(this.#ceiling, limit);
    this.#fast_streak = 0;
  }
}

export type EventScanHit = {
  group: EventScanGroup;
  event: DecodedEvent;
  log: ethers.Log;
};

export type EventScanResult = {
  hits: EventScanHit[];
  decode_failures: number;
  next: ScanPosition | null;
  scanned_from: number | null;
  scanned_to: number | null;
  chunks: number;
  stopped: "limit" | "range" | "budget";
};

function log_key(log: ethers.Log): string {
  const block_hash = (log as unknown as { blockHash?: string }).blockHash ??
    "";
  return `${block_hash}:${log.transactionHash}:${Number(log.index ?? 0)}:${
    String(log.address).toLowerCase()
  }`;
}

function compare_logs(direction: ScanDirection) {
  return (a: ethers.Log, b: ethers.Log): number => {
    const block_diff = Number(a.blockNumber) - Number(b.blockNumber);
    if (block_diff !== 0) {
      return direction === "asc" ? block_diff : -block_diff;
    }
    const a_index = Number(a.index ?? 0);
    const b_index = Number(b.index ?? 0);
    const index_diff = a_index - b_index;
    return direction === "asc" ? index_diff : -index_diff;
  };
}

function past_start(
  log: ethers.Log,
  direction: ScanDirection,
  start: ScanPosition,
): boolean {
  if (start.after_log === undefined) return false;
  if (Number(log.blockNumber) !== start.block) return false;
  const index = Number(log.index ?? 0);
  return direction === "desc"
    ? index >= start.after_log
    : index <= start.after_log;
}

async function map_limit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        out[index] = await fn(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return out;
}

function chunk_addresses(
  addresses: readonly string[],
  size: number,
): string[][] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const address of addresses) {
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(address);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }
  return chunks;
}

function address_limit_error(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  return ADDRESS_LIMIT_RE.test(message);
}

async function fetch_group_logs(
  provider: ethers.AbstractProvider,
  group: EventScanGroup,
  batch: readonly string[],
  chunk_from: number,
  chunk_to: number,
): Promise<ethers.Log[]> {
  const request = (addresses: readonly string[]) =>
    provider.getLogs({
      address: addresses.length === 1 ? addresses[0] : [...addresses],
      fromBlock: chunk_from,
      toBlock: chunk_to,
      topics: [group.topics],
    });

  const fetch_batch = async (
    addresses: readonly string[],
  ): Promise<ethers.Log[]> => {
    try {
      return await request(addresses);
    } catch (e) {
      if (!address_limit_error(e) || addresses.length <= 1) throw e;
      const mid = Math.ceil(addresses.length / 2);
      const [left, right] = await Promise.all([
        fetch_batch(addresses.slice(0, mid)),
        fetch_batch(addresses.slice(mid)),
      ]);
      return left.concat(right);
    }
  };

  const chunks = chunk_addresses(batch, MAX_GETLOGS_ADDRESSES);
  const results = await map_limit(chunks, 2, fetch_batch);
  return results.flat();
}

class ScanTimeoutError extends Error {}

function race_timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  if (!Number.isFinite(ms)) return promise;
  if (ms <= 0) return Promise.reject(new ScanTimeoutError("scan deadline"));
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new ScanTimeoutError("scan deadline")),
        ms,
      );
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function next_block(
  chunk_from: number,
  chunk_to: number,
  direction: ScanDirection,
  from_block: number,
  to_block: number,
): { block: number; exhausted: boolean } {
  if (direction === "desc") {
    const next = chunk_from - 1;
    return { block: next, exhausted: next < from_block };
  }
  const next = chunk_to + 1;
  return { block: next, exhausted: next > to_block };
}

/**
 * Scan decoded protocol logs in either direction with a bounded work budget.
 *
 * A result always describes either an exhausted range, a full page, or a
 * budget stop. No background work survives the returned promise.
 */
export async function scan_events(
  options: EventScanOptions,
): Promise<EventScanResult> {
  const now = options.now ?? (() => Date.now());
  const deadline = options.deadline_ms === undefined
    ? Number.POSITIVE_INFINITY
    : now() + options.deadline_ms;
  const max_blocks = options.max_blocks ?? Number.POSITIVE_INFINITY;
  const groups = options.groups;
  const tuner = options.chunk_tuner ?? new ChunkTuner({
    initial_blocks: options.chunk_blocks,
    max_blocks: options.chunk_blocks_max,
    target_ms: options.chunk_target_ms,
  });
  let cursor = options.start.block;
  let skip_after = options.start.after_log;
  let blocks_scanned = 0;
  let chunks = 0;
  let scanned_from: number | null = null;
  let scanned_to: number | null = null;
  let decode_failures = 0;
  const hits: EventScanHit[] = [];

  if (groups.length === 0) {
    return {
      hits,
      decode_failures,
      next: null,
      scanned_from,
      scanned_to,
      chunks,
      stopped: "range",
    };
  }

  const compare = compare_logs(options.direction);
  const position = (): ScanPosition => ({
    block: cursor,
    ...(skip_after === undefined ? {} : { after_log: skip_after }),
  });
  const budget_result = (next: ScanPosition | null): EventScanResult => ({
    hits,
    decode_failures,
    next,
    scanned_from,
    scanned_to,
    chunks,
    stopped: "budget",
  });

  while (true) {
    if (options.direction === "desc") {
      if (cursor < options.from_block) {
        return {
          hits,
          decode_failures,
          next: null,
          scanned_from,
          scanned_to,
          chunks,
          stopped: "range",
        };
      }
    } else if (cursor > options.to_block) {
      return {
        hits,
        decode_failures,
        next: null,
        scanned_from,
        scanned_to,
        chunks,
        stopped: "range",
      };
    }

    const budget_left = Math.max(0, max_blocks - blocks_scanned);
    if (now() >= deadline || budget_left === 0) {
      return budget_result(
        cursor >= options.from_block && cursor <= options.to_block
          ? position()
          : null,
      );
    }

    const chunk_start = position();
    let chunk_from = 0;
    let chunk_to = 0;
    let raw_logs: ethers.Log[] = [];
    while (true) {
      const remaining_deadline = deadline - now();
      if (remaining_deadline <= 0) return budget_result(chunk_start);
      const width = tuner.next_width(budget_left, remaining_deadline);
      if (width <= 0) return budget_result(chunk_start);
      if (options.direction === "desc") {
        chunk_to = cursor;
        chunk_from = Math.max(options.from_block, chunk_to - width + 1);
      } else {
        chunk_from = cursor;
        chunk_to = Math.min(options.to_block, chunk_from + width - 1);
      }
      const current_width = chunk_to - chunk_from + 1;
      const full_width = current_width === tuner.current;
      const request_timeout = options.request_timeout_ms ??
        Number.POSITIVE_INFINITY;
      const timeout_ms = Math.min(remaining_deadline, request_timeout);
      const deadline_limited = Number.isFinite(remaining_deadline) &&
        remaining_deadline <= request_timeout;
      const request_started = now();
      try {
        const batches = await race_timeout(
          map_limit(
            groups,
            4,
            (group) =>
              fetch_group_logs(
                options.provider,
                group,
                group.addresses,
                chunk_from,
                chunk_to,
              ),
          ),
          timeout_ms,
        );
        raw_logs = batches.flat();
        tuner.record_success(
          current_width,
          Math.max(0, now() - request_started),
          current_width,
          full_width,
        );
        break;
      } catch (e) {
        if (e instanceof ScanTimeoutError) {
          if (deadline_limited || current_width <= 1) {
            return budget_result(chunk_start);
          }
          tuner.record_timeout(current_width, timeout_ms);
        } else {
          const next = shrink_chunk(current_width, e);
          if (next === null) throw e;
          tuner.record_range_shrink(next);
        }
      }
    }

    blocks_scanned += chunk_to - chunk_from + 1;
    chunks++;
    scanned_from = scanned_from === null
      ? chunk_from
      : Math.min(scanned_from, chunk_from);
    scanned_to = scanned_to === null
      ? chunk_to
      : Math.max(scanned_to, chunk_to);

    const unique = new Map<string, ethers.Log>();
    for (const log of raw_logs) unique.set(log_key(log), log);
    const ordered = [...unique.values()]
      .filter((log) =>
        !past_start(log, options.direction, {
          block: cursor,
          after_log: skip_after,
        })
      )
      .sort(compare);

    const matched: EventScanHit[] = [];
    for (const log of ordered) {
      // A log address can only belong to one family in a normal deployment,
      // but checking all groups at that address keeps manifest overlaps safe.
      const candidates = groups.filter((g) =>
        g.addresses.some((address) =>
          address.toLowerCase() === String(log.address).toLowerCase()
        )
      );
      for (const candidate of candidates) {
        const outcome = candidate.decode(log);
        if (!outcome.matched) continue;
        if (outcome.event === null) {
          decode_failures++;
          break;
        }
        if (!candidate.accept(outcome.event)) break;
        matched.push({ group: candidate, event: outcome.event, log });
        break;
      }
    }

    const capacity = options.limit - hits.length;
    if (capacity <= 0) {
      // Should only happen when the caller passed a zero limit.
      return {
        hits,
        decode_failures,
        next: position(),
        scanned_from,
        scanned_to,
        chunks,
        stopped: "limit",
      };
    }

    if (matched.length > capacity) {
      const taken = matched.slice(0, capacity);
      hits.push(...taken);
      const last = taken[taken.length - 1];
      return {
        hits,
        decode_failures,
        next: {
          block: Number(last.log.blockNumber),
          after_log: Number(last.log.index ?? 0),
        },
        scanned_from,
        scanned_to,
        chunks,
        stopped: "limit",
      };
    }

    hits.push(...matched);
    const next = next_block(
      chunk_from,
      chunk_to,
      options.direction,
      options.from_block,
      options.to_block,
    );

    if (options.limit - hits.length === 0) {
      return {
        hits,
        decode_failures,
        next: next.exhausted ? null : { block: next.block },
        scanned_from,
        scanned_to,
        chunks,
        stopped: next.exhausted ? "range" : "limit",
      };
    }

    if (next.exhausted) {
      return {
        hits,
        decode_failures,
        next: null,
        scanned_from,
        scanned_to,
        chunks,
        stopped: "range",
      };
    }

    cursor = next.block;
    skip_after = undefined;
  }
}
