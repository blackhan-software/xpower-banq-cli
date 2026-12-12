import { ethers } from "ethers";

import { addressOf as x } from "../function/address.ts";
import { pool_contract } from "../contract/read/contracts.ts";
import { read_wrapper_ref } from "../contract/read/wrapper.ts";
import { blockSearch } from "../contract/scan/block-search.ts";
import type { McpContext } from "./mcp-context.ts";
import { error_message, error_reason } from "./mcp-errors.ts";
import { log } from "./mcp-log.ts";
import { scan_range } from "../contract/scan/log-scan.ts";
import type { RawHolder } from "./mcp-routescan.ts";

/** Match the explorer cache freshness window for fallback refreshes. */
export const DEFAULT_HOLDER_INDEX_REFRESH_MS = 180_000;
/** Default number of blocks scanned per `eth_getLogs` request. */
export const DEFAULT_HOLDER_INDEX_CHUNK_BLOCKS = 2_000;
/** Re-fetch a small overlap to absorb shallow reorgs. */
export const HOLDER_INDEX_REORG_OVERLAP = 12;
/** Stop refreshing targets that have not been requested recently. */
export const DEFAULT_HOLDER_INDEX_IDLE_MS = 30 * 60_000;
/** Bound the in-memory per-target index table. */
export const MAX_HOLDER_INDEX_TARGETS = 128;
/** Maximum concurrently active target scans (interactive + background). */
export const DEFAULT_HOLDER_INDEX_MAX_CONCURRENCY = 2;
/** Background/prewarm scans allowed concurrently (reserves interactive room). */
export const DEFAULT_HOLDER_INDEX_BACKGROUND_CONCURRENCY = 1;

const TRANSFER_IFACE = new ethers.Interface([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const TRANSFER_TOPIC = TRANSFER_IFACE.getEvent("Transfer")!.topicHash;
const TOTAL_SUPPLY_IFACE = new ethers.Interface([
  "function totalSupply() view returns (uint256)",
]);
const ZERO_ADDRESS_RE = /^0x0{40}$/i;

export type HolderIndexStatus = "idle" | "indexing" | "ready" | "error";

export type HolderIndexFailure = {
  reason: string;
  message: string;
  at: string;
};

export type HolderIndexSnapshot = {
  address: string;
  status: HolderIndexStatus;
  partial: boolean;
  stale: boolean;
  from_block: number | null;
  deploy_block: number | null;
  indexed_to: number | null;
  head_block: number | null;
  holders: RawHolder[] | null;
  holder_count: number | null;
  total_supplied: string | null;
  updated_at: string | null;
  last_error: HolderIndexFailure | null;
};

export type HolderIndexOptions = {
  provider: ethers.AbstractProvider;
  chain_id: number;
  refresh_ms?: number;
  chunk_blocks?: number;
  idle_ms?: number;
  max_targets?: number;
  max_concurrency?: number;
  background_concurrency?: number;
  now?: () => number;
  logger?: (message: string) => void;
};

type TransferEvent = {
  key: string;
  block: number;
  from: string | null;
  to: string | null;
  value: bigint;
};

type TargetState = {
  address: string;
  snapshot: HolderIndexSnapshot;
  balances: Map<string, bigint>;
  /** Transfer events from the last overlap window, for reorg replacement. */
  recent: Map<string, TransferEvent>;
  /** Next block for the initial deploy-to-head scan; null before deploy. */
  cursor: number | null;
  deploy_block: number | null;
  initialized: boolean;
  chunk_blocks: number;
  running: boolean;
  queued: boolean;
  stopped: boolean;
  halted: boolean;
  /** Interactive/fallback target; scheduled ahead of prewarm targets. */
  priority: boolean;
  /** Prewarmed target; stays refreshed and is not evicted first. */
  pinned: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  last_requested_at: number;
  last_success_at: number | null;
};

function empty_snapshot(
  address: string,
  status: HolderIndexStatus,
): HolderIndexSnapshot {
  return {
    address,
    status,
    partial: true,
    stale: false,
    from_block: null,
    deploy_block: null,
    indexed_to: null,
    head_block: null,
    holders: null,
    holder_count: null,
    total_supplied: null,
    updated_at: null,
    last_error: null,
  };
}

function decode_transfer(log: ethers.Log): TransferEvent | null {
  try {
    const parsed = TRANSFER_IFACE.parseLog({
      topics: log.topics as string[],
      data: log.data,
    });
    if (parsed === null) return null;
    const raw_from = String(parsed.args[0]);
    const raw_to = String(parsed.args[1]);
    const from = ZERO_ADDRESS_RE.test(raw_from)
      ? null
      : ethers.getAddress(raw_from);
    const to = ZERO_ADDRESS_RE.test(raw_to) ? null : ethers.getAddress(raw_to);
    const value = BigInt(parsed.args[2]);
    if (value === 0n) return null;
    const block = Number(log.blockNumber);
    const index = Number(log.index ?? 0);
    const tx = String(log.transactionHash ?? "");
    return {
      key: `${tx}:${index}`,
      block,
      from,
      to,
      value,
    };
  } catch {
    return null;
  }
}

function update_balance(
  balances: Map<string, bigint>,
  address: string,
  delta: bigint,
): void {
  const next = (balances.get(address) ?? 0n) + delta;
  if (next === 0n) {
    balances.delete(address);
  } else {
    balances.set(address, next);
  }
}

function apply_event(
  balances: Map<string, bigint>,
  event: TransferEvent,
  sign: bigint,
): void {
  const value = event.value * sign;
  if (event.from !== null) {
    update_balance(balances, event.from, -value);
  }
  if (event.to !== null) {
    update_balance(balances, event.to, value);
  }
}

function sorted_holders(balances: Map<string, bigint>): RawHolder[] {
  return [...balances.entries()]
    .filter(([, quantity]) => quantity > 0n)
    .map(([address, quantity]) => ({ address, quantity }))
    .sort((a, b) => {
      if (a.quantity !== b.quantity) return a.quantity > b.quantity ? -1 : 1;
      return a.address.localeCompare(b.address);
    });
}

function sum_holdings(holders: RawHolder[]): bigint {
  return holders.reduce((sum, holder) => sum + holder.quantity, 0n);
}

/**
 * On-demand, in-memory holder index built from RPC `Transfer` logs.
 *
 * The tool reads snapshots without performing I/O. A background worker per
 * target resolves the deploy block, scans logs in adaptive chunks, and
 * refreshes with a small reorg overlap. Partial balances are never published
 * as a ready holder list.
 */
export class HolderIndex {
  readonly #provider: ethers.AbstractProvider;
  readonly #chain_id: number;
  readonly #refresh_ms: number;
  readonly #default_chunk_blocks: number;
  readonly #idle_ms: number;
  readonly #max_targets: number;
  readonly #max_concurrency: number;
  readonly #background_concurrency: number;
  readonly #now: () => number;
  readonly #logger: (message: string) => void;
  readonly #states = new Map<string, TargetState>();
  readonly #queue: TargetState[] = [];
  #active = 0;
  #active_background = 0;
  #started = false;
  #stopped = false;
  #pause_count = 0;

  constructor(options: HolderIndexOptions) {
    this.#provider = options.provider;
    this.#chain_id = options.chain_id;
    this.#refresh_ms = options.refresh_ms ??
      DEFAULT_HOLDER_INDEX_REFRESH_MS;
    this.#default_chunk_blocks = options.chunk_blocks ??
      DEFAULT_HOLDER_INDEX_CHUNK_BLOCKS;
    this.#idle_ms = options.idle_ms ?? DEFAULT_HOLDER_INDEX_IDLE_MS;
    this.#max_targets = options.max_targets ?? MAX_HOLDER_INDEX_TARGETS;
    this.#max_concurrency = Math.max(
      1,
      options.max_concurrency ?? DEFAULT_HOLDER_INDEX_MAX_CONCURRENCY,
    );
    this.#background_concurrency = Math.max(
      0,
      options.background_concurrency ??
        DEFAULT_HOLDER_INDEX_BACKGROUND_CONCURRENCY,
    );
    this.#now = options.now ?? (() => Date.now());
    this.#logger = options.logger ?? log;
  }

  /** @returns the current clock used for snapshot ages (ms). */
  now_ms(): number {
    return this.#now();
  }

  /**
   * Start the always-on background index. Idempotent. When `discover` is
   * given, its target list is queued as low-priority prewarm work.
   */
  start(discover?: () => Promise<string[]>): void {
    if (this.#started || this.#stopped) return;
    this.#started = true;
    if (discover === undefined) return;
    void discover().then((targets) => {
      if (this.#stopped) return;
      for (const address of targets) {
        try {
          this.prewarm(address);
        } catch (e) {
          this.#logger(
            `holder index (chain ${this.#chain_id}) prewarm target ${
              String(address)
            } ignored: ${error_message(e)}`,
          );
        }
      }
    }).catch((e) => {
      this.#logger(
        `holder index (chain ${this.#chain_id}) prewarm discovery failed: ${
          error_message(e)
        }`,
      );
    });
  }

  /** Pin and enqueue a target for low-priority background indexing. */
  prewarm(address: string): void {
    const checksum = ethers.getAddress(address);
    if (this.#stopped) return;
    const key = checksum.toLowerCase();
    const existing = this.#states.get(key);
    let state = existing;
    if (state === undefined) {
      this.evict_for(key);
      state = this.new_state(checksum);
      state.pinned = true;
      this.#states.set(key, state);
    } else {
      state.pinned = true;
    }
    const now = this.#now();
    state.last_requested_at = now;
    if (!state.running && !state.queued) {
      const age = state.last_success_at === null
        ? Number.POSITIVE_INFINITY
        : now - state.last_success_at;
      if (
        state.snapshot.holders === null ||
        state.snapshot.status === "error" || age >= this.#refresh_ms
      ) {
        if (state.timer !== undefined) {
          clearTimeout(state.timer);
          state.timer = undefined;
        }
        this.enqueue(state);
      }
    }
  }

  /**
   * @returns the latest immutable snapshot without performing I/O.
   */
  snapshot(address: string): HolderIndexSnapshot {
    const checksum = ethers.getAddress(address);
    const state = this.#states.get(checksum.toLowerCase());
    if (state === undefined) return empty_snapshot(checksum, "idle");
    return this.clone_snapshot(state.snapshot);
  }

  /**
   * Ensure a background worker exists for `address` and mark it recently
   * requested. Never performs or awaits network I/O.
   */
  request(address: string): HolderIndexSnapshot {
    const checksum = ethers.getAddress(address);
    if (this.#stopped) return empty_snapshot(checksum, "idle");
    const key = checksum.toLowerCase();
    const existing = this.#states.get(key);
    let state = existing;
    if (state === undefined) {
      this.evict_for(key);
      state = this.new_state(checksum);
      this.#states.set(key, state);
    }
    state.priority = true;
    const now = this.#now();
    state.last_requested_at = now;
    if (state.halted) this.reset_for_retry(state, now);

    const age = state.last_success_at === null
      ? Number.POSITIVE_INFINITY
      : now - state.last_success_at;
    const needs_work = state.snapshot.status === "error" ||
      state.snapshot.holders === null || age >= this.#refresh_ms;
    if (!state.running && !state.queued && needs_work) {
      if (state.timer !== undefined) {
        clearTimeout(state.timer);
        state.timer = undefined;
      }
      this.enqueue(state);
    }
    return this.clone_snapshot(state.snapshot);
  }

  /** @returns true while interactive work has paused background indexing. */
  get paused(): boolean {
    return this.#pause_count > 0;
  }

  /** Pause background prewarm/refresh work; interactive targets still run. */
  pause(): void {
    this.#pause_count++;
  }

  /** Release one pause; background work resumes when no pauses remain. */
  resume(): void {
    if (this.#pause_count === 0) return;
    this.#pause_count--;
    if (this.#pause_count === 0) this.drain();
  }

  private paused_for(state: TargetState): boolean {
    return this.#pause_count > 0 && !state.priority;
  }

  /** Stop all background workers/timers and drop all in-memory state. */
  stop(): void {
    this.#stopped = true;
    for (const state of this.#states.values()) {
      state.stopped = true;
      if (state.timer !== undefined) {
        clearTimeout(state.timer);
        state.timer = undefined;
      }
    }
    this.#queue.length = 0;
    this.#states.clear();
  }

  private clone_snapshot(snapshot: HolderIndexSnapshot): HolderIndexSnapshot {
    return {
      ...snapshot,
      holders: snapshot.holders === null
        ? null
        : snapshot.holders.map((holder) => ({ ...holder })),
      last_error: snapshot.last_error === null
        ? null
        : { ...snapshot.last_error },
    };
  }

  private new_state(address: string): TargetState {
    return {
      address,
      snapshot: empty_snapshot(address, "indexing"),
      balances: new Map(),
      recent: new Map(),
      cursor: null,
      deploy_block: null,
      initialized: false,
      chunk_blocks: this.#default_chunk_blocks,
      running: false,
      queued: false,
      stopped: false,
      halted: false,
      priority: false,
      pinned: false,
      timer: undefined,
      last_requested_at: this.#now(),
      last_success_at: null,
    };
  }

  private reset_for_retry(state: TargetState, now: number): void {
    state.halted = false;
    state.balances.clear();
    state.recent.clear();
    state.cursor = null;
    state.initialized = false;
    state.last_requested_at = now;
    state.last_success_at = null;
    const deploy = state.deploy_block;
    state.snapshot = {
      ...empty_snapshot(state.address, "indexing"),
      from_block: deploy,
      deploy_block: deploy,
    };
  }

  private evict_for(exclude_key: string): void {
    if (this.#max_targets <= 0) return;
    while (this.#states.size >= this.#max_targets) {
      let victim: [string, TargetState] | undefined;
      for (const entry of this.#states) {
        if (
          entry[0] === exclude_key || entry[1].running ||
          entry[1].pinned
        ) continue;
        if (
          victim === undefined ||
          entry[1].last_requested_at < victim[1].last_requested_at
        ) {
          victim = entry;
        }
      }
      if (victim === undefined) {
        for (const entry of this.#states) {
          if (entry[0] === exclude_key || entry[1].running) continue;
          if (
            victim === undefined ||
            entry[1].last_requested_at < victim[1].last_requested_at
          ) {
            victim = entry;
          }
        }
      }
      if (victim === undefined) {
        for (const entry of this.#states) {
          if (entry[0] === exclude_key) continue;
          if (
            victim === undefined ||
            entry[1].last_requested_at < victim[1].last_requested_at
          ) {
            victim = entry;
          }
        }
      }
      if (victim === undefined) break;
      const [victim_key, state] = victim;
      state.stopped = true;
      if (state.timer !== undefined) {
        clearTimeout(state.timer);
        state.timer = undefined;
      }
      this.#states.delete(victim_key);
    }
  }

  private enqueue(state: TargetState): void {
    if (
      state.running || state.queued || state.stopped || this.#stopped
    ) return;
    state.queued = true;
    this.#queue.push(state);
    this.drain();
  }

  private drain(): void {
    for (let i = this.#queue.length - 1; i >= 0; i--) {
      const queued = this.#queue[i];
      if (queued.stopped || queued.running) this.#queue.splice(i, 1);
    }
    while (this.#active < this.#max_concurrency) {
      const interactive = this.#queue.findIndex((state) => state.priority);
      let index = interactive;
      if (index === -1) {
        if (this.#pause_count > 0) break;
        if (this.#active_background >= this.#background_concurrency) break;
        if (this.#queue.length === 0) break;
        index = 0;
      }
      if (index < 0 || index >= this.#queue.length) break;
      const [state] = this.#queue.splice(index, 1);
      state.queued = false;
      if (state.stopped || this.#stopped) continue;
      const background = !state.priority;
      state.running = true;
      this.#active++;
      if (background) this.#active_background++;
      void this.run_state(state).catch((e) => {
        if (!state.stopped && !this.#stopped) {
          this.#logger(
            `holder index (chain ${this.#chain_id}) ${state.address} worker error: ${
              error_message(e)
            }`,
          );
        }
      }).finally(() => {
        state.running = false;
        this.#active--;
        if (background) this.#active_background--;
        if (
          this.#pause_count > 0 && background && !state.stopped &&
          !this.#stopped && !state.queued && !state.halted
        ) {
          state.queued = true;
          this.#queue.push(state);
        } else {
          this.drain();
        }
      });
    }
  }

  private async run_state(state: TargetState): Promise<void> {
    try {
      await this.run_once(state);
    } catch (e) {
      if (!state.stopped && !this.#stopped) this.fail(state, e);
    }
    if (state.stopped || this.#stopped) return;
    if (state.halted) return;
    if (this.paused_for(state)) return;
    const now = this.#now();
    if (!state.pinned && now - state.last_requested_at >= this.#idle_ms) {
      return;
    }
    state.timer = setTimeout(() => {
      state.timer = undefined;
      this.enqueue(state);
    }, this.#refresh_ms);
  }

  private async run_once(state: TargetState): Promise<void> {
    if (state.stopped || this.#stopped) return;
    if (this.paused_for(state)) return;
    const head = await this.#provider.getBlockNumber();
    if (state.stopped || this.#stopped) return;
    if (!state.initialized) {
      await this.bootstrap(state, head);
    } else {
      await this.refresh(state, head);
    }
  }

  private async bootstrap(state: TargetState, head: number): Promise<void> {
    let deploy = state.deploy_block;
    if (deploy === null) {
      deploy = await blockSearch(
        this.#provider,
        state.address,
        "holder token",
      );
      if (state.stopped || this.#stopped) return;
      state.deploy_block = deploy;
      state.snapshot = {
        ...state.snapshot,
        from_block: deploy,
        deploy_block: deploy,
        head_block: head,
        status: "indexing",
        partial: true,
        stale: false,
      };
    }
    const start = state.cursor ?? deploy;
    if (start <= head) {
      const cutoff = head - HOLDER_INDEX_REORG_OVERLAP + 1;
      await this.scan_range(state, start, head, (events, end) => {
        for (const event of events) {
          apply_event(state.balances, event, 1n);
          if (event.block >= cutoff) state.recent.set(event.key, event);
        }
        state.cursor = end + 1;
        this.publish_indexing(state, head, end);
      });
    }
    if (
      state.stopped || this.#stopped || this.paused_for(state)
    ) return;
    this.retain_recent(state, head);
    const holders = sorted_holders(state.balances);
    const supply = await this.read_total_supply(state.address, head);
    if (state.stopped || this.#stopped) return;
    const total = sum_holdings(holders);
    if (total !== supply) {
      this.supply_mismatch(state, head, supply, total);
      return;
    }
    state.initialized = true;
    state.halted = false;
    state.cursor = head + 1;
    const now = this.#now();
    state.last_success_at = now;
    state.snapshot = {
      address: state.address,
      status: "ready",
      partial: false,
      stale: false,
      from_block: deploy,
      deploy_block: deploy,
      indexed_to: head,
      head_block: head,
      holders,
      holder_count: holders.length,
      total_supplied: supply.toString(),
      updated_at: new Date(now).toISOString(),
      last_error: null,
    };
  }

  private async refresh(state: TargetState, head: number): Promise<void> {
    const current = state.snapshot.indexed_to;
    const deploy = state.deploy_block ?? state.snapshot.deploy_block;
    if (deploy === null) {
      await this.bootstrap(state, head);
      return;
    }
    const overlap_from = Math.max(
      deploy,
      (current ?? deploy) - HOLDER_INDEX_REORG_OVERLAP + 1,
    );
    const balances = new Map(state.balances);
    for (const event of state.recent.values()) {
      apply_event(balances, event, -1n);
    }
    const cutoff = head - HOLDER_INDEX_REORG_OVERLAP + 1;
    const recent = new Map<string, TransferEvent>();
    await this.scan_range(state, overlap_from, head, (events) => {
      for (const event of events) {
        apply_event(balances, event, 1n);
        if (event.block >= cutoff) recent.set(event.key, event);
      }
    });
    if (
      state.stopped || this.#stopped || this.paused_for(state)
    ) return;
    const holders = sorted_holders(balances);
    const supply = await this.read_total_supply(state.address, head);
    if (state.stopped || this.#stopped) return;
    const total = sum_holdings(holders);
    if (total !== supply) {
      const at = new Date(this.#now()).toISOString();
      state.snapshot = {
        ...state.snapshot,
        stale: true,
        partial: true,
        last_error: {
          reason: "supply_mismatch",
          message:
            `holder balances sum ${total} != totalSupply ${supply} at block ${head}`,
          at,
        },
      };
      return;
    }
    state.balances.clear();
    for (const [address, quantity] of balances) {
      state.balances.set(address, quantity);
    }
    state.recent.clear();
    for (const [key, event] of recent) state.recent.set(key, event);
    const now = this.#now();
    state.last_success_at = now;
    state.snapshot = {
      address: state.address,
      status: "ready",
      partial: false,
      stale: false,
      from_block: deploy,
      deploy_block: deploy,
      indexed_to: head,
      head_block: head,
      holders,
      holder_count: holders.length,
      total_supplied: supply.toString(),
      updated_at: new Date(now).toISOString(),
      last_error: null,
    };
  }

  private retain_recent(state: TargetState, head: number): void {
    const cutoff = head - HOLDER_INDEX_REORG_OVERLAP + 1;
    for (const [key, event] of state.recent) {
      if (event.block < cutoff) state.recent.delete(key);
    }
  }

  private publish_indexing(
    state: TargetState,
    head: number,
    indexed_to: number,
  ): void {
    state.snapshot = {
      ...state.snapshot,
      address: state.address,
      status: "indexing",
      partial: true,
      stale: false,
      from_block: state.deploy_block,
      deploy_block: state.deploy_block,
      indexed_to,
      head_block: head,
      holders: null,
      holder_count: null,
      total_supplied: null,
      updated_at: new Date(this.#now()).toISOString(),
      last_error: null,
    };
  }

  private supply_mismatch(
    state: TargetState,
    head: number,
    supply: bigint,
    total: bigint,
  ): void {
    const at = new Date(this.#now()).toISOString();
    state.halted = true;
    state.balances.clear();
    state.recent.clear();
    state.cursor = null;
    state.snapshot = {
      ...state.snapshot,
      status: "error",
      partial: true,
      stale: false,
      indexed_to: head,
      head_block: head,
      holders: null,
      holder_count: null,
      total_supplied: supply.toString(),
      updated_at: at,
      last_error: {
        reason: "supply_mismatch",
        message:
          `holder balances sum ${total} != totalSupply ${supply} at block ${head}`,
        at,
      },
    };
  }

  private async scan_range(
    state: TargetState,
    from: number,
    to: number,
    on_chunk: (events: TransferEvent[], scanned_to: number) => void,
  ): Promise<void> {
    let chunk_blocks = state.chunk_blocks;
    await scan_range<TransferEvent>({
      from,
      to,
      chunk_blocks,
      fetch: async (cursor, end) => {
        const logs = await this.#provider.getLogs({
          address: state.address,
          fromBlock: cursor,
          toBlock: end,
          topics: [TRANSFER_TOPIC],
        });
        const events: TransferEvent[] = [];
        for (const log of logs) {
          const event = decode_transfer(log);
          if (event !== null) events.push(event);
        }
        return events;
      },
      should_stop: () =>
        state.stopped || this.#stopped || this.paused_for(state),
      on_shrink: (next) => {
        this.#logger(
          `holder index (chain ${this.#chain_id}) log range too large for ${chunk_blocks} blocks; retrying with ${next}`,
        );
        chunk_blocks = next;
        state.chunk_blocks = next;
      },
      on_chunk: (events, end) => {
        if (state.stopped || this.#stopped) return;
        on_chunk(events, end);
      },
    });
  }

  private async read_total_supply(
    address: string,
    block: number,
  ): Promise<bigint> {
    const data = await this.#provider.call({
      to: address,
      data: TOTAL_SUPPLY_IFACE.encodeFunctionData("totalSupply"),
      blockTag: block,
    });
    const decoded = TOTAL_SUPPLY_IFACE.decodeFunctionResult(
      "totalSupply",
      data,
    );
    return BigInt(decoded[0]);
  }

  private fail(state: TargetState, error: unknown): void {
    const message = error_message(error);
    const at = new Date(this.#now()).toISOString();
    this.#logger(
      `holder index (chain ${this.#chain_id}) ${state.address} error: ${message}`,
    );
    state.snapshot = {
      ...state.snapshot,
      status: state.snapshot.holders === null ? "error" : state.snapshot.status,
      stale: true,
      partial: true,
      last_error: {
        reason: error_reason(error),
        message,
        at,
      },
    };
  }
}

function add_target(
  targets: Set<string>,
  raw: unknown,
): void {
  if (typeof raw !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(raw)) return;
  try {
    const address = ethers.getAddress(raw);
    if (!ZERO_ADDRESS_RE.test(address)) targets.add(address);
  } catch {
    // Ignore malformed addresses discovered from faulty RPC replies.
  }
}

/**
 * Enumerate all supply/borrow position and wrapper contracts for configured
 * pools; used for background prewarm.
 */
export async function discover_holder_targets(
  ctx: McpContext,
): Promise<string[]> {
  const reg = await ctx.registry();
  const targets = new Set<string>();
  const pools = [...reg.pools.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [, pool_address] of pools) {
    const POOL = pool_contract(ctx.provider, ctx.run, pool_address);
    let token_addresses: string[];
    try {
      token_addresses = await POOL.tokens() as string[];
    } catch {
      continue;
    }
    for (const raw_token of token_addresses) {
      let token: bigint;
      try {
        token = BigInt(raw_token);
      } catch {
        continue;
      }
      const token_address = x(token);
      const results = await Promise.allSettled([
        POOL.supplyOf(token_address) as Promise<string>,
        POOL.borrowOf(token_address) as Promise<string>,
        read_wrapper_ref(POOL, token),
      ]);
      if (results[0].status === "fulfilled") {
        add_target(targets, results[0].value);
      }
      if (results[1].status === "fulfilled") {
        add_target(targets, results[1].value);
      }
      if (results[2].status === "fulfilled" && results[2].value.ok) {
        add_target(targets, results[2].value.ref.address);
      }
    }
  }
  return [...targets];
}
