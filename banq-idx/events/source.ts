import { ethers } from "ethers";

import type { RunVersion } from "../../arg/types.ts";
import type { Registry } from "../../env/registry.ts";
import {
  pool_contract,
  token_contract,
  wrapper_contract,
} from "../../contract/read/contracts.ts";
import { read_wrapper_ref } from "../../contract/read/wrapper.ts";
import type {
  DecodedEvent,
  EventFamily,
} from "../../contract/events/event-catalogue.ts";
import { EventChunkCache } from "./cache.ts";
import { ChunkTuner, type EventScanHit } from "./scan.ts";
import { iso } from "../../function/iso.ts";
import { map_limit } from "../../function/map-limit.ts";
import { sanitize } from "../../function/sanitize.ts";
import { sleep } from "../../function/sleep.ts";
import { is_zero_address } from "../../function/validation.ts";
import { IndexError } from "../engine/error.ts";

export const DEFAULT_EVENT_WINDOW_DAYS = 7;
export const DEFAULT_EVENT_DEADLINE_MS = 10_000;
export const DEFAULT_EVENT_RANGE_RESOLUTION_MS = 14_000;
export const DEFAULT_EVENT_CHUNK_BLOCKS = 2_000;
export const DEFAULT_EVENT_MAX_BLOCKS = 100_000;
export const DEFAULT_EVENT_REQUEST_TIMEOUT_MS = 8_000;
export const DEFAULT_BLOCK_RETRY_ATTEMPTS = 3;
export const DEFAULT_BLOCK_RETRY_MS = 100;
export const DEFAULT_EVENT_CACHE_CONFIRMATIONS = 12;
const BLOCK_CACHE_CONFIRMATIONS = 12;
const HEAD_FALLBACK_BLOCKS = 5;
/** Conservative Avalanche C-Chain block interval for timestamp probes. */
const FALLBACK_BLOCK_SECONDS = 2;

export type EventContractManifest = {
  address: string;
  run: RunVersion;
  family: EventFamily;
  pool?: string;
  market_token?: string;
  asset?: string;
};

export type ResolvedEventContract = EventContractManifest & {
  address: string;
};

export type BlockInfo = {
  number: number;
  hash: string;
  timestamp: number;
};

export type ResolvedRange = {
  from_block: number;
  to_block: number;
  anchor: BlockInfo;
  range_defaulted: boolean;
  from_block_time: string;
  to_block_time: string;
};

export type TokenMeta = {
  address: string;
  symbol: string | null;
  decimals: number | null;
  reason: string | null;
};

export type EventSourceOptions = {
  provider: ethers.AbstractProvider;
  chain_id: number;
  run: RunVersion;
  registry: () => Promise<Registry>;
  manifest?: EventContractManifest[];
  chunk_blocks?: number;
  chunk_blocks_max?: number;
  max_blocks?: number;
  deadline_ms?: number;
  request_timeout_ms?: number;
  range_resolution_ms?: number;
  block_retry_attempts?: number;
  block_retry_ms?: number;
  now?: () => number;
  window_days?: number;
  event_cache?: EventChunkCache;
  cache_confirmations?: number;
};

export class EventSource {
  readonly #provider: ethers.AbstractProvider;
  readonly #chain_id: number;
  readonly #run: RunVersion;
  readonly #registry: () => Promise<Registry>;
  readonly #manifest: EventContractManifest[];
  readonly #chunk_blocks: number;
  readonly #chunk_tuner: ChunkTuner;
  readonly #max_blocks: number;
  readonly #deadline_ms: number;
  readonly #request_timeout_ms: number;
  readonly #range_resolution_ms: number;
  readonly #block_retry_attempts: number;
  readonly #block_retry_ms: number;
  readonly #now: () => number;
  readonly #window_days: number;
  readonly #event_cache: EventChunkCache;
  readonly #cache_confirmations: number;
  #latest_head_block: number | null = null;
  readonly #blocks = new Map<number, BlockInfo>();
  readonly #blocks_inflight = new Map<number, Promise<BlockInfo>>();
  readonly #default_ranges = new Map<string, number>();
  readonly #metadata = new Map<string, Promise<TokenMeta>>();
  readonly #assets = new Map<string, Promise<string>>();
  readonly #tokens = new Map<string, Promise<string[]>>();
  readonly #children = new Map<string, Promise<EventContractManifest[]>>();

  constructor(options: EventSourceOptions) {
    this.#provider = options.provider;
    this.#chain_id = options.chain_id;
    this.#run = options.run;
    this.#registry = options.registry;
    this.#manifest = options.manifest ?? [];
    this.#chunk_blocks = options.chunk_blocks ??
      DEFAULT_EVENT_CHUNK_BLOCKS;
    this.#max_blocks = options.max_blocks ?? DEFAULT_EVENT_MAX_BLOCKS;
    this.#deadline_ms = options.deadline_ms ?? DEFAULT_EVENT_DEADLINE_MS;
    this.#request_timeout_ms = options.request_timeout_ms ??
      DEFAULT_EVENT_REQUEST_TIMEOUT_MS;
    this.#range_resolution_ms = options.range_resolution_ms ??
      DEFAULT_EVENT_RANGE_RESOLUTION_MS;
    this.#chunk_tuner = new ChunkTuner({
      initial_blocks: this.#chunk_blocks,
      max_blocks: options.chunk_blocks_max,
      target_ms: Math.max(
        1,
        Math.min(2_000, this.#request_timeout_ms / 4),
      ),
    });
    this.#block_retry_attempts = Math.max(
      1,
      options.block_retry_attempts ?? DEFAULT_BLOCK_RETRY_ATTEMPTS,
    );
    this.#block_retry_ms = Math.max(
      0,
      options.block_retry_ms ?? DEFAULT_BLOCK_RETRY_MS,
    );
    this.#now = options.now ?? (() => Date.now());
    this.#window_days = options.window_days ?? DEFAULT_EVENT_WINDOW_DAYS;
    this.#event_cache = options.event_cache ?? new EventChunkCache();
    this.#cache_confirmations = Math.max(
      0,
      Math.floor(
        options.cache_confirmations ?? DEFAULT_EVENT_CACHE_CONFIRMATIONS,
      ),
    );
  }

  get event_cache(): EventChunkCache {
    return this.#event_cache;
  }

  /**
   * Highest block safe to cache, or null before a head has been observed.
   */
  cache_max_block(): number | null {
    if (this.#latest_head_block === null) return null;
    return this.#latest_head_block - this.#cache_confirmations;
  }

  clear_event_cache(): void {
    this.#event_cache.clear();
  }

  get chunk_blocks(): number {
    return this.#chunk_blocks;
  }

  get chunk_tuner(): ChunkTuner {
    return this.#chunk_tuner;
  }

  get max_blocks(): number {
    return this.#max_blocks;
  }

  get deadline_ms(): number {
    return this.#deadline_ms;
  }

  get request_timeout_ms(): number {
    return this.#request_timeout_ms;
  }

  get range_resolution_ms(): number {
    return this.#range_resolution_ms;
  }

  get now(): () => number {
    return this.#now;
  }

  async read_block(number: number, fresh = false): Promise<BlockInfo> {
    if (!fresh) {
      const hit = this.#blocks.get(number);
      if (hit !== undefined) return hit;
      const pending = this.#blocks_inflight.get(number);
      if (pending !== undefined) return await pending;
      const promise = this.#fetch_block(number);
      this.#blocks_inflight.set(number, promise);
      try {
        return await promise;
      } finally {
        if (this.#blocks_inflight.get(number) === promise) {
          this.#blocks_inflight.delete(number);
        }
      }
    }
    return await this.#fetch_block(number);
  }

  async #fetch_block(number: number): Promise<BlockInfo> {
    let last_error: unknown;
    let last_was_null = false;
    for (let attempt = 0; attempt < this.#block_retry_attempts; attempt++) {
      last_error = undefined;
      last_was_null = false;
      try {
        const block = await this.#provider.getBlock(number);
        if (block !== null) {
          const info: BlockInfo = {
            number: Number(block.number),
            hash: String(block.hash),
            timestamp: Number(block.timestamp),
          };
          this.#blocks.set(number, info);
          return info;
        }
        last_was_null = true;
      } catch (e) {
        last_error = e;
      }
      if (attempt + 1 < this.#block_retry_attempts) {
        await sleep(this.#block_retry_ms);
      }
    }
    if (last_was_null || last_error === undefined) {
      throw new IndexError(
        "not_found",
        `block ${number} is not available from the provider`,
      );
    }
    throw last_error;
  }

  async #head_block(): Promise<BlockInfo> {
    const head = await this.#provider.getBlockNumber();
    let last_error: unknown;
    for (let offset = 0; offset <= HEAD_FALLBACK_BLOCKS; offset++) {
      const number = head - offset;
      if (number < 0) break;
      try {
        return await this.read_block(number, true);
      } catch (e) {
        last_error = e;
        if (!(e instanceof IndexError) || e.reason !== "not_found") throw e;
      }
    }
    if (last_error !== undefined) throw last_error;
    throw new IndexError(
      "not_found",
      `head block ${head} is not available from the provider`,
    );
  }

  async verify_anchor(block: number, hash: string): Promise<void> {
    const current = await this.read_block(block, true);
    if (current.hash.toLowerCase() !== hash.toLowerCase()) {
      this.#event_cache.clear();
      throw new IndexError(
        "reorged",
        `anchor block ${block} changed; restart the query`,
      );
    }
  }

  async #timestamp_block(number: number): Promise<BlockInfo> {
    try {
      return await this.read_block(number);
    } catch (e) {
      if (e instanceof IndexError && e.reason === "not_found") {
        throw new IndexError(
          "not_found",
          `block history before block ${
            number + 1
          } is unavailable from the provider; use a recent timestamp or an explicit available block range`,
        );
      }
      throw e;
    }
  }

  #estimated_block_seconds(): number {
    let earliest: BlockInfo | undefined;
    let latest: BlockInfo | undefined;
    for (const block of this.#blocks.values()) {
      if (block.number === 0 || block.timestamp <= 0) continue;
      if (earliest === undefined || block.number < earliest.number) {
        earliest = block;
      }
      if (latest === undefined || block.number > latest.number) {
        latest = block;
      }
    }
    if (
      earliest !== undefined && latest !== undefined &&
      latest.number > earliest.number && latest.timestamp > earliest.timestamp
    ) {
      const seconds = (latest.timestamp - earliest.timestamp) /
        (latest.number - earliest.number);
      if (Number.isFinite(seconds) && seconds >= 0.05 && seconds <= 86_400) {
        return seconds;
      }
    }
    return FALLBACK_BLOCK_SECONDS;
  }

  async #lower_bound(
    target_seconds: number,
    high_block: number,
  ): Promise<number> {
    const high_info = await this.read_block(high_block);
    if (high_info.timestamp < target_seconds) return high_block + 1;
    if (high_block === 0) return 0;

    let high = high_block;
    let high_ts = high_info.timestamp;
    let low = 0;
    let low_ts: number | undefined;

    // Calibrate from one recent block when possible, then start near the
    // estimated target block and bracket with exponential adjustment. Every
    // probe still updates a monotonic bracket, so an inaccurate estimate only
    // affects probe count, not correctness.
    let seconds = this.#estimated_block_seconds();
    try {
      const calibration = await this.#timestamp_block(high_block - 1);
      const block_delta = high_block - calibration.number;
      const time_delta = high_ts - calibration.timestamp;
      if (block_delta > 0 && time_delta > 0) {
        const observed = time_delta / block_delta;
        if (
          Number.isFinite(observed) && observed >= 0.05 && observed <= 86_400
        ) {
          seconds = observed;
        }
      }
    } catch (e) {
      if (!(e instanceof IndexError) || e.reason !== "not_found") throw e;
    }
    const offset = Math.max(
      1,
      Math.ceil(Math.max(0, high_ts - target_seconds) / seconds),
    );
    const estimated = Math.max(0, high_block - offset);
    let estimate_info: BlockInfo | undefined;
    try {
      estimate_info = await this.#timestamp_block(estimated);
    } catch (e) {
      if (!(e instanceof IndexError) || e.reason !== "not_found") throw e;
    }

    if (estimate_info === undefined) {
      // The estimate landed before available history. Fall back to a cautious
      // exponential walk from the known upper bound.
      let step = 1;
      while (true) {
        const probe = Math.max(0, high_block - step);
        const block = await this.#timestamp_block(probe);
        if (block.timestamp >= target_seconds) {
          high = probe;
          high_ts = block.timestamp;
          if (probe === 0) return 0;
          step *= 2;
        } else {
          low = probe + 1;
          low_ts = block.timestamp;
          break;
        }
      }
    } else if (estimate_info.timestamp >= target_seconds) {
      high = estimated;
      high_ts = estimate_info.timestamp;
      if (estimated === 0) return 0;
      let step = 1;
      while (true) {
        let probe = high - step;
        if (probe <= 0) probe = 0;
        const block = await this.#timestamp_block(probe);
        if (block.timestamp >= target_seconds) {
          high = probe;
          high_ts = block.timestamp;
          if (probe === 0) return 0;
          step *= 2;
        } else {
          low = probe + 1;
          low_ts = block.timestamp;
          break;
        }
      }
    } else {
      low = estimated + 1;
      low_ts = estimate_info.timestamp;
      let below = estimated;
      let step = 1;
      while (low < high) {
        const probe = below + step;
        if (probe >= high) break;
        const block = await this.#timestamp_block(probe);
        if (block.timestamp < target_seconds) {
          below = probe;
          low = probe + 1;
          low_ts = block.timestamp;
          step *= 2;
        } else {
          high = probe;
          high_ts = block.timestamp;
          break;
        }
      }
    }

    // Block 0 may carry the genesis sentinel timestamp 0. Check block 1
    // directly so a pre-chain target resolves without narrowing from an
    // anomalous bracket endpoint across the whole chain.
    if (low === 1) {
      if (high === 1) return 1;
      const first = await this.#timestamp_block(1);
      if (first.timestamp >= target_seconds) return 1;
      low = 2;
      low_ts = first.timestamp;
    }

    // Narrow the bracket with interpolation when timestamps are well-behaved,
    // falling back to midpoint search to guarantee logarithmic worst case.
    let slow_rounds = 0;
    while (low < high) {
      const span = high - low;
      let mid = low + Math.floor(span / 2);
      if (
        span > 4 && low > 0 && low_ts !== undefined && low_ts > 0 &&
        high_ts > low_ts && slow_rounds < 2
      ) {
        let estimate = low + Math.floor(
          ((target_seconds - low_ts) * span) / (high_ts - low_ts),
        );
        if (estimate >= high) estimate = high - 1;
        if (estimate <= low) estimate = low + 1;
        if (estimate > low && estimate < high) mid = estimate;
      }
      const block = await this.#timestamp_block(mid);
      const before = high - low;
      if (block.timestamp < target_seconds) {
        low = mid + 1;
        low_ts = block.timestamp;
      } else {
        high = mid;
        high_ts = block.timestamp;
      }
      if ((high - low) * 4 > before * 3) slow_rounds++;
      else slow_rounds = 0;
    }
    return low;
  }

  /**
   * Resolve timestamp and block bounds into one inclusive block range.
   * Timestamps are half-open; block bounds are inclusive.
   */
  async resolve_range(input: {
    from_ms?: number;
    to_ms?: number;
    from_block?: number;
    to_block?: number;
  }): Promise<ResolvedRange> {
    if (
      input.from_ms !== undefined && input.to_ms !== undefined &&
      input.from_ms >= input.to_ms
    ) {
      throw new IndexError(
        "invalid_argument",
        "from must be before to",
      );
    }
    if (
      input.from_block !== undefined && input.to_block !== undefined &&
      input.from_block > input.to_block
    ) {
      throw new IndexError(
        "invalid_argument",
        "from_block must not be after to_block",
      );
    }

    const head_info = await this.#head_block();
    const head = head_info.number;
    this.#latest_head_block = this.#latest_head_block === null
      ? head
      : Math.max(this.#latest_head_block, head);
    for (const number of [...this.#blocks.keys()]) {
      if (number > head - BLOCK_CACHE_CONFIRMATIONS) {
        this.#blocks.delete(number);
      }
    }
    let upper = input.to_block === undefined
      ? head
      : Math.min(input.to_block, head);
    let timestamp_upper: number | undefined;
    if (input.to_ms !== undefined) {
      const exclusive_seconds = Math.ceil(input.to_ms / 1000);
      const first_at_or_after = await this.#lower_bound(
        exclusive_seconds,
        head,
      );
      timestamp_upper = first_at_or_after - 1;
      upper = Math.min(upper, timestamp_upper);
    }
    if (upper < 0) {
      throw new IndexError(
        "not_found",
        "the requested time range is before available chain history; use a later timestamp or an explicit block range",
      );
    }
    const anchor = upper === head ? head_info : await this.read_block(
      upper,
      upper > head - BLOCK_CACHE_CONFIRMATIONS,
    );
    if (
      timestamp_upper === 0 &&
      head > 0 &&
      anchor.number === 0 &&
      anchor.timestamp === 0
    ) {
      throw new IndexError(
        "not_found",
        "the requested time range is before available chain history; use a later timestamp or an explicit block range",
      );
    }

    let lower = input.from_block ?? 0;
    if (input.from_ms !== undefined) {
      const inclusive_seconds = Math.ceil(input.from_ms / 1000);
      lower = Math.max(
        lower,
        await this.#lower_bound(inclusive_seconds, anchor.number),
      );
    }
    let range_defaulted = false;
    if (input.from_ms === undefined && input.from_block === undefined) {
      range_defaulted = true;
      const range_key =
        `${anchor.number}:${anchor.hash.toLowerCase()}:${this.#window_days}`;
      const cached = this.#default_ranges.get(range_key);
      if (cached !== undefined) {
        lower = cached;
      } else {
        lower = await this.#lower_bound(
          anchor.timestamp - this.#window_days * 86_400,
          anchor.number,
        );
        this.#default_ranges.set(range_key, lower);
        if (this.#default_ranges.size > 64) {
          const oldest = this.#default_ranges.keys().next().value;
          if (oldest !== undefined) this.#default_ranges.delete(oldest);
        }
      }
    }
    if (lower > anchor.number) {
      if (
        input.from_ms !== undefined &&
        input.from_ms > head_info.timestamp * 1000
      ) {
        throw new IndexError(
          "invalid_argument",
          "from must not be after the latest block",
        );
      }
      if (input.from_ms !== undefined) {
        throw new IndexError(
          "not_found",
          "the requested time range is before available chain history; use a later timestamp or an explicit block range",
        );
      }
      throw new IndexError(
        "not_found",
        "the requested range is outside available chain history; use an explicit available block range",
      );
    }

    const from_block = Math.max(0, lower);
    const from_block_info = await this.read_block(from_block);
    const to_block_info = anchor;
    return {
      from_block,
      to_block: anchor.number,
      anchor: to_block_info,
      range_defaulted,
      from_block_time: iso(from_block_info.timestamp),
      to_block_time: iso(anchor.timestamp),
    };
  }

  async metadata(address: string): Promise<TokenMeta> {
    const key = address.toLowerCase();
    const hit = this.#metadata.get(key);
    if (hit !== undefined) return await hit;
    const promise = (async (): Promise<TokenMeta> => {
      const token = token_contract(this.#provider, ethers.getAddress(address));
      const [symbol_result, decimals_result] = await Promise.allSettled([
        token.symbol() as Promise<string>,
        token.decimals() as Promise<bigint>,
      ]);
      let symbol: string | null = null;
      let decimals: number | null = null;
      let reason: string | null = null;
      if (symbol_result.status === "fulfilled") {
        symbol = sanitize(symbol_result.value);
      } else {
        reason = "symbol_unavailable";
      }
      if (decimals_result.status === "fulfilled") {
        const parsed = Number(decimals_result.value);
        if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 255) {
          decimals = parsed;
        } else {
          reason = "invalid_decimals";
        }
      } else {
        reason = "decimals_unavailable";
      }
      return {
        address: ethers.getAddress(address),
        symbol,
        decimals,
        reason,
      };
    })();
    this.#metadata.set(key, promise);
    try {
      return await promise;
    } catch (e) {
      this.#metadata.delete(key);
      throw e;
    }
  }

  async asset_of(address: string): Promise<string> {
    const key = address.toLowerCase();
    const hit = this.#assets.get(key);
    if (hit !== undefined) return await hit;
    const promise = (async () => {
      const contract = wrapper_contract(
        this.#provider,
        ethers.getAddress(address),
      );
      return ethers.getAddress(String(await contract.asset()));
    })();
    this.#assets.set(key, promise);
    try {
      return await promise;
    } catch (e) {
      this.#assets.delete(key);
      throw e;
    }
  }

  /**
   * Resolve the concrete contracts for a set of logical event types.
   */
  async contracts_for(
    types: readonly string[],
    filters: {
      pool?: string;
      run?: RunVersion;
    } = {},
  ): Promise<ResolvedEventContract[]> {
    const families = new Set<EventFamily>();
    for (const type of types) {
      const family = type.split(".")[0] as EventFamily;
      families.add(family);
    }
    const out = new Map<string, ResolvedEventContract>();
    const add = (contract: EventContractManifest) => {
      if (filters.run !== undefined && contract.run !== filters.run) return;
      if (
        filters.pool !== undefined && contract.pool !== undefined &&
        contract.pool.toUpperCase() !== filters.pool.toUpperCase()
      ) {
        return;
      }
      if (
        filters.pool !== undefined && contract.pool === undefined &&
        families.size > 0
      ) {
        return;
      }
      const key = `${contract.family}:${
        ethers.getAddress(contract.address).toLowerCase()
      }`;
      if (!out.has(key)) {
        out.set(key, {
          ...contract,
          address: ethers.getAddress(contract.address),
        });
      }
    };

    let pool_entries = this.#manifest.filter((entry) =>
      entry.family === "pool"
    );
    if (pool_entries.length === 0) {
      const reg = await this.#registry();
      pool_entries = [...reg.pools.entries()].map(([name, address]) => ({
        address: ethers.getAddress(ethers.hexlify(ethers.toBeHex(address, 20))),
        run: this.#run,
        family: "pool" as const,
        pool: name,
      }));
    }

    for (const entry of this.#manifest) {
      if (entry.family !== "pool") {
        if (families.has(entry.family)) add(entry);
      }
    }

    const selected_pools = pool_entries.filter((pool) => {
      if (filters.run !== undefined && pool.run !== filters.run) return false;
      if (
        filters.pool !== undefined &&
        (pool.pool ?? "").toUpperCase() !== filters.pool.toUpperCase()
      ) {
        return false;
      }
      return true;
    });
    const needed = new Set(
      [...families].filter((family) =>
        family === "position" || family === "vault" || family === "wrapper"
      ),
    );
    await map_limit(selected_pools, 4, async (pool) => {
      if (families.has("pool")) add(pool);
      if (needed.size === 0) return;
      const children = await this.#pool_children(pool, needed);
      for (const child of children) {
        if (families.has(child.family)) add(child);
      }
    });

    const result = [...out.values()];
    await Promise.all(
      result.map(async (contract) => {
        if (
          (contract.family === "vault" || contract.family === "wrapper") &&
          contract.asset === undefined
        ) {
          try {
            contract.asset = await this.asset_of(contract.address);
          } catch (e) {
            throw new IndexError(
              "rpc_unavailable",
              `cannot resolve asset for ${contract.family} ${contract.address}: ${
                e instanceof Error ? e.message : String(e)
              }`,
            );
          }
        }
      }),
    );
    return result;
  }

  async #pool_tokens(pool: EventContractManifest): Promise<string[]> {
    const key = `${pool.run}:${pool.address.toLowerCase()}`;
    const hit = this.#tokens.get(key);
    if (hit !== undefined) return await hit;
    const promise = (async () => {
      const contract = pool_contract(
        this.#provider,
        pool.run,
        ethers.getAddress(pool.address),
      );
      const tokens_raw = await contract.tokens() as string[];
      return tokens_raw.map((token) => ethers.getAddress(token));
    })();
    this.#tokens.set(key, promise);
    try {
      return await promise;
    } catch (e) {
      this.#tokens.delete(key);
      throw e;
    }
  }

  async #pool_family_children(
    pool: EventContractManifest,
    family: "position" | "vault" | "wrapper",
  ): Promise<EventContractManifest[]> {
    const key = `${pool.run}:${pool.address.toLowerCase()}:${family}`;
    const hit = this.#children.get(key);
    if (hit !== undefined) return await hit;
    const promise = (async () => {
      const contract = pool_contract(
        this.#provider,
        pool.run,
        ethers.getAddress(pool.address),
      );
      const tokens = await this.#pool_tokens(pool);
      const out: EventContractManifest[] = [];
      await map_limit(tokens, 4, async (token) => {
        if (family === "position") {
          const [supply_raw, borrow_raw] = await Promise.all([
            contract.supplyOf(token) as Promise<string>,
            contract.borrowOf(token) as Promise<string>,
          ]);
          for (const position of [supply_raw, borrow_raw]) {
            const address = ethers.getAddress(position);
            if (!is_zero_address(address)) {
              out.push({
                address,
                run: pool.run,
                family: "position",
                pool: pool.pool,
                market_token: token,
              });
            }
          }
        } else if (family === "vault") {
          const vault = ethers.getAddress(
            await contract.vaultOf(token) as string,
          );
          if (!is_zero_address(vault)) {
            out.push({
              address: vault,
              run: pool.run,
              family: "vault",
              pool: pool.pool,
              market_token: token,
            });
          }
        } else {
          const wrapper = await read_wrapper_ref(contract, BigInt(token));
          if (wrapper.ok) {
            out.push({
              address: wrapper.ref.address,
              run: pool.run,
              family: "wrapper",
              pool: pool.pool,
              market_token: token,
            });
          } else if (wrapper.reason !== "no_wrapper") {
            throw new IndexError(
              "rpc_unavailable",
              `cannot resolve wrapper for token ${token}: ${wrapper.reason}`,
            );
          }
        }
      });
      return out;
    })();
    this.#children.set(key, promise);
    try {
      return await promise;
    } catch (e) {
      this.#children.delete(key);
      throw e;
    }
  }

  async #pool_children(
    pool: EventContractManifest,
    needed: ReadonlySet<EventFamily>,
  ): Promise<EventContractManifest[]> {
    const families = ([...needed] as Array<
      "position" | "vault" | "wrapper"
    >).sort();
    const lists = await Promise.all(
      families.map((family) => this.#pool_family_children(pool, family)),
    );
    return lists.flat();
  }

  market_token_of(
    event: DecodedEvent,
    contract: EventContractManifest,
  ): string | null {
    if (event.token_address !== null) return event.token_address;
    return this.market_token_of_contract(contract);
  }

  market_token_of_contract(
    contract: EventContractManifest,
  ): string | null {
    if (contract.family === "position") {
      return contract.market_token ?? null;
    }
    if (contract.family === "wrapper") {
      return contract.market_token ?? contract.asset ?? null;
    }
    if (contract.family === "vault") {
      return contract.asset ?? contract.market_token ?? null;
    }
    return null;
  }

  async enrich_page(
    hits: EventScanHit[],
    contracts: Map<string, ResolvedEventContract>,
  ): Promise<Record<string, unknown>[]> {
    const block_numbers = [
      ...new Set(hits.map((hit) => hit.event.block_number)),
    ];
    const blocks = new Map<number, BlockInfo>();
    await Promise.all(block_numbers.map(async (number) => {
      blocks.set(number, await this.read_block(number));
    }));

    const addresses = new Set<string>();
    for (const hit of hits) {
      const contract = contracts.get(hit.event.contract.toLowerCase());
      const market = contract === undefined
        ? null
        : this.market_token_of(hit.event, contract);
      if (market !== null) addresses.add(market.toLowerCase());
      for (const amount of hit.event.amounts) {
        const token = amount.token_address ??
          (amount.source === "contract"
            ? hit.event.contract
            : amount.source === "asset"
            ? contract?.asset ?? null
            : null);
        if (token !== null) addresses.add(token.toLowerCase());
      }
    }
    const metadata = new Map<string, TokenMeta>();
    await Promise.all([...addresses].map(async (address) => {
      metadata.set(address, await this.metadata(address));
    }));

    const meta_json = (meta: TokenMeta | undefined) => {
      if (meta === undefined) return null;
      return {
        address: meta.address,
        symbol: meta.symbol,
        decimals: meta.decimals,
      };
    };

    return hits.map((hit) => {
      const event = hit.event;
      const contract = contracts.get(hit.event.contract.toLowerCase());
      const block = blocks.get(event.block_number);
      if (
        block !== undefined && event.block_hash !== null &&
        block.hash.toLowerCase() !== event.block_hash.toLowerCase()
      ) {
        this.#event_cache.clear();
        throw new IndexError(
          "reorged",
          `block ${event.block_number} changed during the scan`,
        );
      }
      const market = contract === undefined
        ? event.token_address
        : this.market_token_of(event, contract);
      const market_meta = market === null
        ? undefined
        : metadata.get(market.toLowerCase());
      const amounts: Record<string, unknown> = {};
      for (const amount of event.amounts) {
        const token = amount.token_address ??
          (amount.source === "contract"
            ? event.contract
            : amount.source === "asset"
            ? contract?.asset ?? null
            : null);
        const meta = token === null
          ? undefined
          : metadata.get(token.toLowerCase());
        const raw = BigInt(amount.raw);
        const value = meta?.decimals === null || meta?.decimals === undefined
          ? null
          : ethers.formatUnits(raw, meta.decimals);
        amounts[amount.name] = {
          raw: amount.raw,
          value,
          token: meta_json(meta),
          reason: value === null
            ? meta?.reason ?? "token_metadata_unavailable"
            : null,
        };
      }
      return {
        id: `${this.#chain_id}:${event.tx_hash}:${event.log_index}`,
        type: event.type,
        family: event.family,
        run: event.run,
        contract: {
          address: event.contract,
          family: event.family,
          pool: contract?.pool ?? null,
        },
        block: {
          number: event.block_number,
          hash: block?.hash ?? event.block_hash,
          time: block === undefined ? null : iso(block.timestamp),
        },
        transaction: {
          hash: event.tx_hash,
          index: event.tx_index,
        },
        log_index: event.log_index,
        participants: event.participants,
        token: meta_json(market_meta),
        fields: event.fields,
        amounts,
      };
    });
  }
}
