import { Decimal } from "decimal.js";
import { ethers } from "ethers";

import { read_wrapper_info } from "../contract/read/wrapper.ts";

import {
  error_message,
  error_reason,
  McpError,
} from "../banq-mcp/mcp-errors.ts";
import type { HolderIndexSnapshot } from "../banq-mcp/mcp-holders-index.ts";
import type { HolderPage, RawHolder } from "../banq-mcp/mcp-routescan.ts";
import { amount_of, hex, sanitize } from "./tool/amounts.ts";
import { pool_contract, position_contract } from "./tool/contracts.ts";
import { resolve_pool, resolve_pool_token } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import type { Amount, McpContext, ToolOutput } from "./types.ts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const CONVERSION_CONCURRENCY = 8;
const FALLBACK_EXPLORER_REASONS = new Set([
  "explorer_unavailable",
  "explorer_rate_limited",
  "timeout",
]);

export type GetHoldersArgs = {
  pool: string;
  token: string;
  mode: "supply" | "borrow";
  wrapped?: boolean;
  limit?: number;
  page?: number;
  source?: "auto" | "routescan" | "rpc";
};

type WrapperTarget = {
  address: string;
  asset: string;
  symbol: string;
  decimals: number;
  total_supply: bigint;
  total_assets: bigint;
  contract: ethers.Contract;
};

type WrappedMeta = {
  address: string;
  asset: string;
  symbol: string;
  decimals: number;
  total_supply: Amount;
  total_assets: Amount;
};

type HolderBalance = {
  address: string;
  balance: Amount;
  share: string | null;
};

type WrappedHolderBalance = {
  address: string;
  shares: Amount;
  assets: Amount | null;
  assets_reason: string | null;
  share: string | null;
};

type ExplorerFailure = {
  reason: string;
  message: string;
};

type SourceOutcome =
  | { page: HolderPage }
  | { fallback: { error: ExplorerFailure | null } };

type FallbackContext = {
  pool: string;
  symbol: string;
  token: bigint;
  token_decimals: number;
  mode: "supply" | "borrow";
  wrapped: boolean;
  target_address: string;
  page: number;
  limit: number;
  total_supply: Amount;
  wrapper: WrapperTarget | null;
  wrapper_meta: WrappedMeta | null;
  explorer_error: ExplorerFailure | null;
};

function share_of(quantity: bigint, total_supply: bigint): string | null {
  if (total_supply === 0n) return null;
  return new Decimal(quantity.toString())
    .div(total_supply.toString())
    .toFixed(6);
}

function lag_blocks(snapshot: HolderIndexSnapshot): number | null {
  if (snapshot.head_block === null || snapshot.indexed_to === null) return null;
  return Math.max(0, snapshot.head_block - snapshot.indexed_to);
}

function scan_meta(
  snapshot: HolderIndexSnapshot,
  range_covered: boolean,
  range_reason: string | null,
): Record<string, unknown> {
  return {
    phase: snapshot.phase,
    from_block: snapshot.from_block,
    to_block: snapshot.indexed_to,
    indexed_to: snapshot.indexed_to,
    head_block: snapshot.head_block,
    deploy_block: snapshot.deploy_block,
    lag_blocks: lag_blocks(snapshot),
    holder_count: snapshot.holder_count,
    range_covered,
    range_reason,
  };
}

function snapshot_age_ms(
  ctx: McpContext,
  snapshot: HolderIndexSnapshot,
): number | null {
  if (snapshot.updated_at === null) return null;
  const parsed = Date.parse(snapshot.updated_at);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, ctx.holders_index.now_ms() - parsed);
}

async function holders_source(
  ctx: McpContext,
  source: "auto" | "routescan" | "rpc",
  address: string,
  page: number,
  limit: number,
): Promise<SourceOutcome> {
  if (source === "rpc") return { fallback: { error: null } };
  if (source === "routescan") {
    const result = await ctx.call(() =>
      ctx.routescan.list(address, page, limit)
    );
    return { page: result };
  }
  try {
    const result = await ctx.call(() =>
      ctx.routescan.list(address, page, limit)
    );
    return { page: result };
  } catch (e) {
    const reason = error_reason(e);
    if (!FALLBACK_EXPLORER_REASONS.has(reason)) throw e;
    return { fallback: { error: { reason, message: error_message(e) } } };
  }
}

async function map_limit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        out[index] = await fn(items[index], index);
      }
    },
  );
  await Promise.all(workers);
  return out;
}

async function resolve_wrapper(
  pool: ethers.Contract,
  token: bigint,
  symbol: string,
  position_address: string,
): Promise<WrapperTarget> {
  const result = await read_wrapper_info(pool, token);
  if (!result.ok) {
    if (result.reason === "no_wrapper") {
      throw new McpError("not_found", `${symbol} has no wrapper (no_wrapper)`);
    }
    if (result.reason === "invalid_wrapper_address") {
      throw new McpError(
        "not_found",
        `${symbol} has an invalid wrapper address`,
      );
    }
    throw new McpError(
      "not_found",
      `${symbol} wrapper is unavailable (wrapper_unavailable)`,
    );
  }
  const { wrapper, contract } = result;
  if (wrapper.asset.toLowerCase() !== position_address.toLowerCase()) {
    throw new McpError(
      "invalid_argument",
      `wrapper ${wrapper.address} wraps ${wrapper.asset}, not the supply position ${position_address} for ${symbol}`,
    );
  }
  return {
    address: wrapper.address,
    asset: wrapper.asset,
    symbol: sanitize(wrapper.symbol),
    decimals: wrapper.decimals,
    total_supply: wrapper.total_supply,
    total_assets: wrapper.total_assets,
    contract,
  };
}

async function wrapped_rows(
  ctx: McpContext,
  wrapper: WrapperTarget,
  raw_rows: RawHolder[],
  token_decimals: number,
): Promise<{
  holders: WrappedHolderBalance[];
  conversion_failed: boolean;
}> {
  const assets = await ctx.call(() =>
    map_limit(
      raw_rows,
      CONVERSION_CONCURRENCY,
      async (holder) => {
        try {
          const assets_raw = BigInt(
            await wrapper.contract.convertToAssets(holder.quantity) as bigint,
          );
          return { assets_raw, reason: null };
        } catch {
          return { assets_raw: null, reason: "read_failed" };
        }
      },
    )
  );
  const holders: WrappedHolderBalance[] = raw_rows.map((holder, index) => {
    const converted = assets[index];
    return {
      address: holder.address,
      shares: amount_of(holder.quantity, wrapper.decimals),
      assets: converted.assets_raw === null
        ? null
        : amount_of(converted.assets_raw, token_decimals),
      assets_reason: converted.reason,
      share: share_of(holder.quantity, wrapper.total_supply),
    };
  });
  return {
    holders,
    conversion_failed: assets.some((a) => a.assets_raw === null),
  };
}

async function fallback_output(
  ctx: McpContext,
  args: FallbackContext,
): Promise<ToolOutput> {
  const snapshot = ctx.holders_index.request(args.target_address);
  const explorer_error = args.explorer_error;
  const fallback = explorer_error !== null;
  const explorer_fields = fallback ? { explorer_error } : {};
  const source_label = fallback ? "rpc fallback" : "rpc index";
  const base = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    pool: args.pool,
    token: args.symbol,
    token_address: hex(args.token),
    mode: args.mode,
    wrapped: args.wrapped,
    contract: args.target_address,
    source: "rpc",
    fallback,
    page: args.page,
    limit: args.limit,
  };

  if (snapshot.status !== "ready" || snapshot.holders === null) {
    const status = snapshot.status === "error" ? "error" : "indexing";
    const reason = status === "error"
      ? (snapshot.last_error?.reason ?? "index_failed")
      : "indexing";
    const state_label = status === "error" ? "unavailable" : "warming up";
    const phase_label = snapshot.phase === null ? "" : ` (${snapshot.phase})`;
    const retry_hint = status === "error"
      ? snapshot.last_error?.reason === "timeout"
        ? "retry the request to resume from its saved cursor"
        : "retry shortly"
      : "retry shortly";
    const text = fallback
      ? `Routescan failed (${explorer_error.reason}); RPC holder index is ${state_label}${phase_label} for ${args.symbol} in ${args.pool}; ${retry_hint}`
      : `RPC holder index is ${state_label}${phase_label} for ${args.symbol} in ${args.pool}; ${retry_hint}`;
    return {
      text,
      structured: {
        ...base,
        ...explorer_fields,
        status,
        phase: snapshot.phase,
        partial: true,
        stale: snapshot.stale,
        reason,
        has_more: false,
        last_error: snapshot.last_error,
        retry_after_ms: ctx.holders_index.refresh_ms,
        scan: scan_meta(snapshot, false, reason),
        fetched_at: snapshot.updated_at,
        cached: false,
        age_ms: null,
        total_supply: args.total_supply,
        wrapper: args.wrapper_meta,
        holders: null,
      },
    };
  }

  const start = (args.page - 1) * args.limit;
  const raw_rows = snapshot.holders.slice(start, start + args.limit);
  const has_more = snapshot.holders.length > start + raw_rows.length;
  const scan = scan_meta(snapshot, true, null);
  const fetched_at = snapshot.updated_at;
  const cached = true;
  const age_ms = snapshot_age_ms(ctx, snapshot);
  const stale = snapshot.stale;
  const reason = stale
    ? (snapshot.last_error?.reason ?? "stale_snapshot")
    : null;

  if (args.wrapped && args.wrapper !== null && args.wrapper_meta !== null) {
    const { holders, conversion_failed } = await wrapped_rows(
      ctx,
      args.wrapper,
      raw_rows,
      args.token_decimals,
    );
    const partial = conversion_failed || snapshot.partial || stale;
    const status = stale ? "stale" : partial ? "partial" : "ready";
    const text =
      `${holders.length} wrapped ${args.mode} holder(s) for ${args.wrapper_meta.symbol} (${args.symbol}) in ${args.pool} (${source_label}${
        stale ? ", stale" : ""
      }${has_more ? ", more available" : ""})`;
    return {
      text,
      structured: {
        ...base,
        ...explorer_fields,
        status,
        phase: snapshot.phase,
        partial,
        stale,
        reason,
        has_more,
        last_error: snapshot.last_error,
        scan,
        fetched_at,
        cached,
        age_ms,
        total_supply: args.total_supply,
        wrapper: args.wrapper_meta,
        holders,
      },
    };
  }

  const holders: HolderBalance[] = raw_rows.map((holder) => ({
    address: holder.address,
    balance: amount_of(holder.quantity, args.token_decimals),
    share: share_of(
      holder.quantity,
      BigInt(args.total_supply.raw),
    ),
  }));
  const partial = snapshot.partial || stale;
  const status = stale ? "stale" : partial ? "partial" : "ready";
  const text =
    `${holders.length} ${args.mode} holder(s) for ${args.symbol} in ${args.pool} (${source_label}${
      stale ? ", stale" : ""
    }${has_more ? ", more available" : ""})`;
  return {
    text,
    structured: {
      ...base,
      ...explorer_fields,
      status,
      phase: snapshot.phase,
      partial,
      stale,
      reason,
      has_more,
      last_error: snapshot.last_error,
      scan,
      fetched_at,
      cached,
      age_ms,
      total_supply: args.total_supply,
      wrapper: null,
      holders,
    },
  };
}

/**
 * `get_holders` — top suppliers/borrowers from Routescan, with an on-demand
 * RPC log-index fallback and optional ERC-4626 wrapped position support.
 */
export async function get_holders(
  ctx: McpContext,
  args: GetHoldersArgs,
): Promise<ToolOutput> {
  const limit = args.limit ?? DEFAULT_LIMIT;
  const page = args.page ?? 1;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new McpError(
      "invalid_argument",
      `limit must be an integer between 1 and ${MAX_LIMIT}`,
    );
  }
  if (!Number.isInteger(page) || page < 1) {
    throw new McpError("invalid_argument", "page must be a positive integer");
  }
  const wrapped = args.wrapped === true;
  if (wrapped && args.mode !== "supply") {
    throw new McpError(
      "invalid_argument",
      "wrapped holders are only available for supply mode; wrappers wrap supply positions",
    );
  }
  const source = args.source ?? "auto";
  if (source !== "auto" && source !== "routescan" && source !== "rpc") {
    throw new McpError(
      "invalid_argument",
      `unknown source: ${source} (valid: auto, routescan, rpc)`,
    );
  }

  const pool = await resolve_pool(ctx, args.pool);
  const POOL = pool_contract(ctx, pool.address);
  const token_addrs = (await POOL.tokens() as string[]).map((t) => BigInt(t));
  const token = await resolve_pool_token(ctx, token_addrs, args.token);
  const [symbol, token_decimals] = await Promise.all([
    symbol_of(ctx, token),
    decimals_of(ctx, token),
  ]);
  const position_raw = args.mode === "supply"
    ? await POOL.supplyOf(hex(token)) as string
    : await POOL.borrowOf(hex(token)) as string;
  const position_address = ethers.getAddress(String(position_raw));

  if (wrapped) {
    const wrapper = await resolve_wrapper(
      POOL,
      token,
      symbol,
      position_address,
    );
    const total_supply = amount_of(wrapper.total_supply, wrapper.decimals);
    const meta: WrappedMeta = {
      address: wrapper.address,
      asset: wrapper.asset,
      symbol: wrapper.symbol,
      decimals: wrapper.decimals,
      total_supply,
      total_assets: amount_of(wrapper.total_assets, token_decimals),
    };
    const outcome = await holders_source(
      ctx,
      source,
      wrapper.address,
      page,
      limit,
    );
    if ("fallback" in outcome) {
      return fallback_output(ctx, {
        pool: pool.name,
        symbol,
        token,
        token_decimals,
        mode: args.mode,
        wrapped: true,
        target_address: wrapper.address,
        page,
        limit,
        total_supply,
        wrapper,
        wrapper_meta: meta,
        explorer_error: outcome.fallback.error,
      });
    }
    const page_result = outcome.page;
    const { holders, conversion_failed } = await wrapped_rows(
      ctx,
      wrapper,
      page_result.holders,
      token_decimals,
    );
    const has_more = page_result.returned >= limit;
    const partial = page_result.skipped > 0 || conversion_failed;
    const text =
      `${holders.length} wrapped ${args.mode} holder(s) for ${wrapper.symbol} (${symbol}) in ${pool.name} (${
        page_result.cached ? "cached" : "fresh"
      }${has_more ? ", more available" : ""})`;
    return {
      text,
      structured: {
        chain_id: ctx.chain_id,
        run: ctx.run,
        pool: pool.name,
        token: symbol,
        token_address: hex(token),
        mode: args.mode,
        wrapped: true,
        contract: wrapper.address,
        source: "routescan",
        status: partial ? "partial" : "ready",
        fetched_at: new Date(page_result.fetched_at).toISOString(),
        cached: page_result.cached,
        age_ms: page_result.age_ms,
        page,
        limit,
        has_more,
        partial,
        total_supply,
        wrapper: meta,
        holders,
      },
    };
  }

  const P = position_contract(ctx, position_address);
  const position_total_supply = BigInt(await P.totalSupply() as bigint);
  const total_supply = amount_of(position_total_supply, token_decimals);
  const outcome = await holders_source(
    ctx,
    source,
    position_address,
    page,
    limit,
  );
  if ("fallback" in outcome) {
    return fallback_output(ctx, {
      pool: pool.name,
      symbol,
      token,
      token_decimals,
      mode: args.mode,
      wrapped: false,
      target_address: position_address,
      page,
      limit,
      total_supply,
      wrapper: null,
      wrapper_meta: null,
      explorer_error: outcome.fallback.error,
    });
  }
  const page_result = outcome.page;
  const holders: HolderBalance[] = page_result.holders.map((holder) => ({
    address: holder.address,
    balance: amount_of(holder.quantity, token_decimals),
    share: share_of(holder.quantity, position_total_supply),
  }));
  const has_more = page_result.returned >= limit;
  const partial = page_result.skipped > 0;
  const text =
    `${holders.length} ${args.mode} holder(s) for ${symbol} in ${pool.name} (${
      page_result.cached ? "cached" : "fresh"
    }${has_more ? ", more available" : ""})`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      pool: pool.name,
      token: symbol,
      token_address: hex(token),
      mode: args.mode,
      wrapped: false,
      contract: position_address,
      source: "routescan",
      status: partial ? "partial" : "ready",
      fetched_at: new Date(page_result.fetched_at).toISOString(),
      cached: page_result.cached,
      age_ms: page_result.age_ms,
      page,
      limit,
      has_more,
      partial,
      total_supply,
      wrapper: null,
      holders,
    },
  };
}
