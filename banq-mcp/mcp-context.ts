import type { ethers } from "ethers";

import type { RunVersion } from "../arg/types.ts";
import type { Network } from "../cfg/network.ts";
import { discover, type Registry } from "../env/registry.ts";
import { provider_ring } from "../function/provider.ts";
import { McpError } from "./mcp-errors.ts";
import { HolderIndex } from "./mcp-holders-index.ts";
import { type EventContractManifest, EventSource } from "./mcp-events.ts";
import { log } from "./mcp-log.ts";
import { type CacheLoader, RoleIndex } from "./mcp-roles-index.ts";
import { type RoutescanFetch, RoutescanHolderList } from "./mcp-routescan.ts";

/** Per-tool deadline. `list_roles` opts into a longer one. */
export const DEFAULT_TIMEOUT_MS = 15_000;
/** Deadline for aggregate reads that fan out over multiple pools. */
export const DEFAULT_AGGREGATE_TIMEOUT_MS = 30_000;

export type { Network };

export const CHAIN_ID: Record<Network, number> = {
  mainnet: 43114,
  testnet: 43113,
};

export type McpContext = {
  network: Network;
  chain_id: number;
  run: RunVersion;
  provider: ethers.AbstractProvider;
  /** Discovered, memoized protocol registry. */
  registry: () => Promise<Registry>;
  /** Run a tool call with a deadline. */
  call: <T>(fn: () => Promise<T>, timeout_ms?: number) => Promise<T>;
  /** Deadline used by aggregate tools that fan out across pools. */
  aggregate_timeout_ms: number;
  /** Memoize a promise by key (cleared on rejection). */
  memo: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  /** Background ACMA role index; queries read its snapshot only. */
  roles_index: RoleIndex;
  /** Cached Routescan holder-list client (TTL + in-flight coalescing). */
  routescan: RoutescanHolderList;
  /** On-demand RPC holder-log fallback index. */
  holders_index: HolderIndex;
  /** Stateless historical event source and its bounded metadata caches. */
  events: EventSource;
  destroy: () => void;
};

export type ContextOptions = {
  network: Network;
  chain_id: number;
  run: RunVersion;
  provider: ethers.AbstractProvider;
  registry: () => Promise<Registry>;
  destroy?: () => void;
  timeout_ms?: number;
  aggregate_timeout_ms?: number;
  roles_refresh_ms?: number;
  roles_chunk_blocks?: number;
  roles_provisional_window?: number;
  roles_deploy_retry_ms?: number;
  roles_cache_loader?: CacheLoader;
  routescan_api_key?: string;
  routescan_fetch?: RoutescanFetch;
  routescan_now?: () => number;
  routescan_ttl_ms?: number;
  routescan_max_entries?: number;
  routescan_timeout_ms?: number;
  holders_index_refresh_ms?: number;
  holders_index_chunk_blocks?: number;
  holders_index_idle_ms?: number;
  holders_index_max_targets?: number;
  holders_index_max_concurrency?: number;
  holders_index_background_concurrency?: number;
  holders_index_warmup_ms?: number;
  holders_index_now?: () => number;
  holders_index_logger?: (message: string) => void;
  event_contracts?: EventContractManifest[];
  events_chunk_blocks?: number;
  events_chunk_blocks_max?: number;
  events_max_blocks?: number;
  events_deadline_ms?: number;
  events_request_timeout_ms?: number;
  events_range_resolution_ms?: number;
  events_block_retry_attempts?: number;
  events_block_retry_ms?: number;
  events_now?: () => number;
  events_window_days?: number;
};

/**
 * Build a context around an existing provider and registry. Tests use this
 * directly; `open_context` wires production providers.
 */
export function context(options: ContextOptions): McpContext {
  const timeout_ms = options.timeout_ms ?? DEFAULT_TIMEOUT_MS;
  const aggregate_timeout_ms = options.aggregate_timeout_ms ??
    DEFAULT_AGGREGATE_TIMEOUT_MS;
  const memos = new Map<string, Promise<unknown>>();
  const routescan = new RoutescanHolderList({
    network: options.network,
    chain_id: options.chain_id,
    api_key: options.routescan_api_key,
    ttl_ms: options.routescan_ttl_ms,
    max_entries: options.routescan_max_entries,
    timeout_ms: options.routescan_timeout_ms,
    fetch: options.routescan_fetch,
    now: options.routescan_now,
  });
  const holders_index = new HolderIndex({
    provider: options.provider,
    chain_id: options.chain_id,
    refresh_ms: options.holders_index_refresh_ms,
    chunk_blocks: options.holders_index_chunk_blocks,
    idle_ms: options.holders_index_idle_ms,
    max_targets: options.holders_index_max_targets,
    max_concurrency: options.holders_index_max_concurrency,
    background_concurrency: options.holders_index_background_concurrency,
    warmup_ms: options.holders_index_warmup_ms,
    now: options.holders_index_now,
    logger: options.holders_index_logger,
  });

  const events = new EventSource({
    provider: options.provider,
    chain_id: options.chain_id,
    run: options.run,
    registry: options.registry,
    manifest: options.event_contracts,
    chunk_blocks: options.events_chunk_blocks,
    chunk_blocks_max: options.events_chunk_blocks_max,
    max_blocks: options.events_max_blocks,
    deadline_ms: options.events_deadline_ms,
    request_timeout_ms: options.events_request_timeout_ms,
    range_resolution_ms: options.events_range_resolution_ms,
    block_retry_attempts: options.events_block_retry_attempts,
    block_retry_ms: options.events_block_retry_ms,
    now: options.events_now,
    window_days: options.events_window_days,
  });

  const call = async <T>(
    fn: () => Promise<T>,
    ms: number = timeout_ms,
  ): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new McpError(
                  "timeout",
                  `tool call exceeded ${ms}ms`,
                ),
              ),
            ms,
          );
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  const memo = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const hit = memos.get(key);
    if (hit !== undefined) return hit as Promise<T>;
    const promise = fn().catch((e) => {
      memos.delete(key);
      throw e;
    });
    memos.set(key, promise);
    return promise;
  };

  const roles_index = new RoleIndex({
    provider: options.provider,
    chain_id: options.chain_id,
    run: options.run,
    registry: options.registry,
    refresh_ms: options.roles_refresh_ms,
    chunk_blocks: options.roles_chunk_blocks,
    provisional_window: options.roles_provisional_window,
    deploy_retry_ms: options.roles_deploy_retry_ms,
    cache_loader: options.roles_cache_loader,
  });
  const destroy = () => {
    roles_index.stop();
    routescan.clear();
    holders_index.stop();
    options.destroy?.();
  };

  return {
    network: options.network,
    chain_id: options.chain_id,
    run: options.run,
    provider: options.provider,
    registry: options.registry,
    call,
    aggregate_timeout_ms,
    memo,
    roles_index,
    routescan,
    holders_index,
    events,
    destroy,
  };
}

/**
 * Open a provider ring, verify the chain id, and build a context.
 *
 * @throws {McpError} `wrong_network` when the RPC does not serve the expected chain
 */
export async function open_context(
  options: {
    network: Network;
    run: RunVersion;
    urls: string[];
    timeout_ms?: number;
    routescan_api_key?: string;
    event_contracts?: EventContractManifest[];
    events_chunk_blocks?: number;
    events_chunk_blocks_max?: number;
    events_max_blocks?: number;
    events_deadline_ms?: number;
    events_request_timeout_ms?: number;
    events_range_resolution_ms?: number;
    events_window_days?: number;
  },
): Promise<McpContext> {
  const chain_id = CHAIN_ID[options.network];
  const routescan_api_key = options.routescan_api_key ??
    Deno.env.get("BANQ_ROUTESCAN_API_KEY") ??
    Deno.env.get("ROUTESCAN_API_KEY");
  const ring = provider_ring(options.urls);
  try {
    const network = await ring.provider.getNetwork();
    if (Number(network.chainId) !== chain_id) {
      throw new McpError(
        "wrong_network",
        `RPC serves chain ${network.chainId}, expected ${chain_id} (${options.network})`,
      );
    }
    let registry: Promise<Registry> | undefined;
    const ctx = context({
      network: options.network,
      chain_id,
      run: options.run,
      provider: ring.provider,
      registry: () => {
        registry ??= discover(ring.provider, options.run);
        return registry;
      },
      destroy: ring.destroy,
      timeout_ms: options.timeout_ms,
      routescan_api_key,
      event_contracts: options.event_contracts,
      events_chunk_blocks: options.events_chunk_blocks,
      events_chunk_blocks_max: options.events_chunk_blocks_max,
      events_max_blocks: options.events_max_blocks,
      events_deadline_ms: options.events_deadline_ms,
      events_request_timeout_ms: options.events_request_timeout_ms,
      events_range_resolution_ms: options.events_range_resolution_ms,
      events_window_days: options.events_window_days,
    });
    log(
      `connected to ${options.network} (chain ${chain_id}) via ${options.urls.length} endpoint(s)`,
    );
    return ctx;
  } catch (e) {
    ring.destroy();
    throw e;
  }
}
