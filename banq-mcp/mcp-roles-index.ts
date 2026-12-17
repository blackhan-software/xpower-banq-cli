import type { ethers } from "ethers";

import type { RunVersion } from "../arg/types.ts";
import type { Registry } from "../env/registry.ts";
import { addressOf as x } from "../function/address.ts";
import { events_from_cache, load_cache } from "../contract/acma/acma-cache.ts";
import { fetch_logs, find_deploy_block } from "../contract/acma/acma-events.ts";
import { reconstruct } from "../contract/acma/acma-state.ts";
import type {
  AcmaCacheData,
  AcmaEvent,
  AcmaState,
} from "../contract/acma/acma-types.ts";
import { error_message, error_reason } from "./mcp-errors.ts";
import { log } from "./mcp-log.ts";
import { scan_range } from "../contract/scan/log-scan.ts";

/** Default background refresh interval for governance state. */
export const DEFAULT_REFRESH_MS = 5 * 60_000;
/** Default number of blocks scanned per `eth_getLogs` request. */
export const DEFAULT_CHUNK_BLOCKS = 2_000;
/** Fast provisional window used before the deploy block is known. */
export const DEFAULT_PROVISIONAL_WINDOW = 20_000;
/** Initial delay before retrying a failed ACMA deploy-block lookup. */
export const DEFAULT_DEPLOY_RETRY_MS = 30_000;
/** Re-fetch a small overlap to absorb shallow reorgs. */
const REORG_OVERLAP = 12;

export type RoleIndexStatus = "indexing" | "partial" | "ready" | "error";

export type RoleIndexFailure = {
  reason: string;
  message: string;
  at: string;
};

export type RoleIndexSnapshot = {
  acma: string | null;
  status: RoleIndexStatus;
  partial: boolean;
  stale: boolean;
  from_block: number | null;
  indexed_to: number | null;
  head_block: number | null;
  deploy_block: number | null;
  events_count: number;
  state: AcmaState | null;
  last_error: RoleIndexFailure | null;
  updated_at: string | null;
};

export type CacheLoader = (
  chain_id: number,
  acma_address: string,
) => AcmaCacheData | null;

export type RoleIndexOptions = {
  provider: ethers.AbstractProvider;
  chain_id: number;
  run: RunVersion;
  registry: () => Promise<Registry>;
  refresh_ms?: number;
  chunk_blocks?: number;
  provisional_window?: number;
  deploy_retry_ms?: number;
  cache_loader?: CacheLoader;
  logger?: (message: string) => void;
};

type Step = {
  from: number;
  to: number;
  /** Called after each successful chunk. */
  on_chunk: (events: AcmaEvent[], scanned_to: number) => void;
};

/**
 * Background ACMA indexer.
 *
 * Reads a `banq acma` cache when one exists, otherwise bootstraps from the
 * chain in the background. Queries read only {@link snapshot}; they never wait
 * for indexing or historical RPC calls.
 */
export class RoleIndex {
  private readonly provider: ethers.AbstractProvider;
  private readonly chain_id: number;
  private readonly run: RunVersion;
  private readonly registry: () => Promise<Registry>;
  private readonly refresh_ms: number;
  private chunk_blocks: number;
  private readonly provisional_window: number;
  private readonly deploy_retry_ms: number;
  private readonly cache_loader: CacheLoader;
  private readonly logger: (message: string) => void;

  private readonly events = new Map<string, AcmaEvent>();
  private readonly backfill_events = new Map<string, AcmaEvent>();

  private acma_hex: string | null = null;
  private from_block: number | null = null;
  private indexed_to: number | null = null;
  private head_block: number | null = null;
  private deploy_block: number | null = null;
  private initialized = false;
  private backfill_cursor: number | null = null;
  private backfill_target: number | null = null;
  private deploy_error: RoleIndexFailure | null = null;
  private deploy_failures = 0;
  private deploy_retry_delay_ms = 0;

  private started = false;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pause_count = 0;
  private loop_running = false;
  private resume_queued = false;

  private snapshot_value: RoleIndexSnapshot = {
    acma: null,
    status: "indexing",
    partial: true,
    stale: false,
    from_block: null,
    indexed_to: null,
    head_block: null,
    deploy_block: null,
    events_count: 0,
    state: null,
    last_error: null,
    updated_at: null,
  };

  constructor(options: RoleIndexOptions) {
    this.provider = options.provider;
    this.chain_id = options.chain_id;
    this.run = options.run;
    this.registry = options.registry;
    this.refresh_ms = options.refresh_ms ?? DEFAULT_REFRESH_MS;
    this.chunk_blocks = options.chunk_blocks ?? DEFAULT_CHUNK_BLOCKS;
    this.provisional_window = options.provisional_window ??
      DEFAULT_PROVISIONAL_WINDOW;
    this.deploy_retry_ms = Math.max(
      1,
      options.deploy_retry_ms ?? DEFAULT_DEPLOY_RETRY_MS,
    );
    this.cache_loader = options.cache_loader ?? load_cache;
    this.logger = options.logger ?? log;
  }

  /**
   * Start indexing in the background. Idempotent.
   */
  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    void this.run_loop();
  }

  /** @returns true while interactive work has paused background indexing. */
  get paused(): boolean {
    return this.pause_count > 0;
  }

  /** Pause between log chunks; in-flight work stops at the next boundary. */
  pause(): void {
    this.pause_count++;
  }

  /** Release one pause and resume indexing when no pauses remain. */
  resume(): void {
    if (this.pause_count === 0) return;
    this.pause_count--;
    if (this.pause_count > 0 || !this.started || this.stopped) return;
    if (this.loop_running) {
      this.resume_queued = true;
      return;
    }
    void this.run_loop();
  }

  /**
   * Stop scheduling and prevent further snapshot mutations.
   */
  stop(): void {
    this.stopped = true;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * @returns the latest immutable snapshot. Never performs I/O.
   */
  snapshot(): RoleIndexSnapshot {
    return this.snapshot_value;
  }

  private async run_loop(): Promise<void> {
    if (this.loop_running || this.stopped) return;
    this.loop_running = true;
    try {
      if (this.paused) return;
      if (!this.initialized) {
        await this.bootstrap();
      } else {
        await this.refresh();
      }
      if (this.paused || this.stopped) return;
      if (
        !this.initialized || this.deploy_block === null ||
        this.backfill_pending()
      ) {
        await this.finish_bootstrap();
      }
    } catch (e) {
      if (!this.stopped) this.fail(e);
    } finally {
      this.loop_running = false;
    }
    if (this.stopped || this.paused) return;
    const delay = this.resume_queued
      ? 0
      : this.deploy_retry_delay_ms > 0
      ? Math.min(this.refresh_ms, this.deploy_retry_delay_ms)
      : this.refresh_ms;
    this.resume_queued = false;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run_loop();
    }, delay);
  }

  private async bootstrap(): Promise<void> {
    if (this.acma_hex === null) {
      const reg = await this.registry();
      if (reg.acma === 0n) {
        throw new Error("ACMA address was not discovered");
      }
      this.acma_hex = x(reg.acma);
    }
    const acma = this.acma_hex;

    const cached = this.load_cached(acma);
    if (cached !== null) {
      for (const ev of cached.events) this.add_event(this.events, ev);
      // The cache's scanned range is authoritative even when it has no events.
      this.from_block = cached.data.fromBlock;
      this.indexed_to = cached.data.toBlock;
      this.initialized = true;
      this.publish("partial", true);
      await this.catch_up_head();
      return;
    }

    const head = await this.provider.getBlockNumber();
    if (this.stopped || this.paused) return;
    this.head_block = head;
    if (
      this.from_block === null || this.indexed_to === null ||
      this.indexed_to < this.from_block
    ) {
      const from = Math.max(0, head - this.provisional_window);
      this.from_block = from;
      this.indexed_to = null;
    }
    const from = this.indexed_to === null
      ? this.from_block
      : this.indexed_to + 1;
    if (from <= head) {
      const completed = await this.step({
        from,
        to: head,
        on_chunk: (events, scanned_to) => {
          for (const ev of events) this.add_event(this.events, ev);
          this.indexed_to = scanned_to;
          // Publish each chunk so `list_roles` can serve a partial snapshot
          // while the provisional window is still being scanned.
          this.publish("partial", true);
        },
      });
      if (!completed) return;
    }
    if (this.stopped || this.paused) return;
    this.indexed_to = head;
    this.initialized = true;
    this.publish("partial", true);
  }

  private load_cached(
    acma: string,
  ): { data: AcmaCacheData; events: AcmaEvent[] } | null {
    try {
      const data = this.cache_loader(this.chain_id, acma);
      if (data === null) return null;
      if (data.fromBlock > data.toBlock) return null;
      return { data, events: events_from_cache(data) };
    } catch (e) {
      this.logger(`acma cache ignored: ${error_message(e)}`);
      return null;
    }
  }

  private async finish_bootstrap(): Promise<void> {
    if (this.acma_hex === null || !this.initialized) return;

    if (this.deploy_block === null) {
      try {
        const deploy = await find_deploy_block(this.provider, this.acma_hex);
        if (this.stopped) return;
        this.deploy_block = deploy;
        this.deploy_error = null;
        this.deploy_failures = 0;
        this.deploy_retry_delay_ms = 0;
        this.snapshot_value = {
          ...this.snapshot_value,
          deploy_block: deploy,
          last_error: null,
          updated_at: new Date().toISOString(),
        };
        this.logger(
          `ACMA deploy block resolved: ${deploy} (${this.acma_hex})`,
        );
      } catch (e) {
        if (!this.stopped) {
          const at = new Date().toISOString();
          const failure: RoleIndexFailure = {
            reason: error_reason(e),
            message: error_message(e),
            at,
          };
          this.deploy_error = failure;
          this.deploy_failures++;
          this.deploy_retry_delay_ms = Math.min(
            this.refresh_ms,
            this.deploy_retry_ms *
              (2 ** Math.min(this.deploy_failures - 1, 5)),
          );
          this.snapshot_value = {
            ...this.snapshot_value,
            status: this.snapshot_value.state === null ? "error" : "partial",
            partial: true,
            deploy_block: null,
            last_error: failure,
            updated_at: at,
          };
          this.logger(
            `ACMA deploy block lookup failed: ${
              error_message(e)
            }; retrying in ${this.deploy_retry_delay_ms}ms`,
          );
        }
        // Keep serving the provisional/cache snapshot; retry with backoff.
        return;
      }
    }

    const deploy = this.deploy_block;
    if (deploy === null) return;
    const coverage_from = this.from_block ?? Number.MAX_SAFE_INTEGER;
    if (deploy < coverage_from) {
      const wanted_target = coverage_from - 1;
      const existing_cursor = this.backfill_cursor;
      if (
        existing_cursor === null ||
        this.backfill_target !== wanted_target ||
        existing_cursor < deploy ||
        existing_cursor > wanted_target + 1
      ) {
        this.backfill_events.clear();
        this.backfill_cursor = deploy;
        this.backfill_target = wanted_target;
      }
      const target = this.backfill_target!;
      const cursor = this.backfill_cursor!;
      if (cursor <= target) {
        const completed = await this.step({
          from: cursor,
          to: target,
          on_chunk: (events, scanned_to) => {
            for (const ev of events) {
              this.add_event(this.backfill_events, ev);
            }
            this.backfill_cursor = scanned_to + 1;
          },
        });
        if (!completed) return;
      }
      if (this.stopped || this.paused) return;
      for (const [key, ev] of this.backfill_events) {
        this.events.set(key, ev);
      }
      this.backfill_events.clear();
      this.backfill_cursor = null;
      this.backfill_target = null;
      this.from_block = deploy;
    } else if ((this.from_block ?? deploy) < deploy) {
      // The provisional window started before deploy; nothing exists earlier.
      this.from_block = deploy;
    }
    this.publish(this.is_partial() ? "partial" : "ready", this.is_partial());
  }

  private backfill_pending(): boolean {
    return this.backfill_cursor !== null && this.backfill_target !== null &&
      this.backfill_cursor <= this.backfill_target;
  }

  private async catch_up_head(): Promise<void> {
    const head = await this.provider.getBlockNumber();
    if (this.stopped) return;
    this.head_block = head;
    if (this.indexed_to !== null && head <= this.indexed_to) {
      this.publish("partial", true);
      return;
    }
    const from = (this.indexed_to ?? -1) + 1;
    const completed = await this.step({
      from,
      to: head,
      on_chunk: (events, scanned_to) => {
        for (const ev of events) this.add_event(this.events, ev);
        this.indexed_to = scanned_to;
        this.publish("partial", true);
      },
    });
    if (!completed) return;
    this.indexed_to = head;
    this.publish("partial", true);
  }

  private async refresh(): Promise<void> {
    if (this.acma_hex === null) return;
    const head = await this.provider.getBlockNumber();
    if (this.stopped) return;
    this.head_block = head;
    const current = this.indexed_to;
    if (current !== null && head > current) {
      const overlap_from = Math.max(
        this.from_block ?? 0,
        current - REORG_OVERLAP + 1,
      );
      const fresh: AcmaEvent[] = [];
      const completed = await this.step({
        from: overlap_from,
        to: head,
        on_chunk: (events) => {
          fresh.push(...events);
        },
      });
      if (!completed) return;
      if (this.stopped || this.paused) return;
      for (const [key, ev] of this.events) {
        if (ev.block >= overlap_from) this.events.delete(key);
      }
      for (const ev of fresh) this.add_event(this.events, ev);
      this.indexed_to = head;
    }
    this.publish(this.is_partial() ? "partial" : "ready", this.is_partial());
  }

  private async step(step: Step): Promise<boolean> {
    if (this.acma_hex === null) return false;
    let chunk_blocks = this.chunk_blocks;
    await scan_range<AcmaEvent>({
      from: step.from,
      to: step.to,
      chunk_blocks,
      fetch: (from, to) =>
        fetch_logs(
          this.provider,
          this.run,
          this.acma_hex!,
          from,
          to,
          to - from + 1,
        ),
      should_stop: () => this.stopped || this.paused,
      on_shrink: (next) => {
        this.logger(
          `ACMA log range too large for ${chunk_blocks} blocks; retrying with ${next}`,
        );
        chunk_blocks = next;
        this.chunk_blocks = next;
      },
      on_chunk: (events, end) => step.on_chunk(events, end),
    });
    return !this.stopped && !this.paused;
  }

  private add_event(map: Map<string, AcmaEvent>, ev: AcmaEvent): void {
    map.set(`${ev.txHash}:${ev.logIndex}`, ev);
  }

  private sorted_events(): AcmaEvent[] {
    return [...this.events.values()].sort((a, b) =>
      a.block - b.block || a.logIndex - b.logIndex ||
      a.txHash.localeCompare(b.txHash)
    );
  }

  private is_partial(): boolean {
    if (!this.initialized) return true;
    if (this.deploy_block === null) return true;
    return (this.from_block ?? this.deploy_block) > this.deploy_block;
  }

  private publish(status: RoleIndexStatus, partial: boolean): void {
    // `indexed_to` can be populated mid-bootstrap after each chunk so partial
    // snapshots are servable before the provisional window finishes.
    const state = this.initialized || this.indexed_to !== null
      ? reconstruct(this.sorted_events())
      : null;
    this.snapshot_value = {
      acma: this.acma_hex,
      status,
      partial,
      stale: false,
      from_block: this.from_block,
      indexed_to: this.indexed_to,
      head_block: this.head_block,
      deploy_block: this.deploy_block,
      events_count: this.events.size,
      state,
      last_error: this.deploy_error,
      updated_at: new Date().toISOString(),
    };
  }

  private fail(e: unknown): void {
    const message = error_message(e);
    this.logger(`ACMA index error: ${message}`);
    this.snapshot_value = {
      ...this.snapshot_value,
      status: this.snapshot_value.state === null
        ? "error"
        : this.snapshot_value.status,
      stale: true,
      last_error: {
        reason: error_reason(e),
        message,
        at: new Date().toISOString(),
      },
    };
  }
}
