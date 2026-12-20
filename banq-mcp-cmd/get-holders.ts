import { Decimal } from "decimal.js";
import { ethers } from "ethers";

import { read_wrapper_info } from "../contract/read/wrapper.ts";

import { error_reason } from "../banq-mcp/mcp-errors.ts";
import type { HolderIndexSnapshot } from "../banq-mcp/mcp-holders-index.ts";
import type { HolderPage, RawHolder } from "../banq-mcp/mcp-routescan.ts";
import { map_limit } from "../function/map-limit.ts";
import { amount_of, hex, sanitize } from "./tool/amounts.ts";
import { pool_contract, position_contract } from "./tool/contracts.ts";
import { resolve_pool, resolve_pool_token } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import { define_tool } from "./tool/define.ts";
import { display_error, tool_error } from "./prompts/errors.ts";
import { render_get_holders } from "./prompts/summary.ts";
import type { Amount, McpContext } from "./types.ts";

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

type HolderTarget = {
  address: string;
  total_supply: Amount;
  total_supply_raw: bigint;
  wrapper: WrapperTarget | null;
  wrapper_meta: WrappedMeta | null;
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

function snapshot_status(
  partial: boolean,
  stale: boolean,
): "stale" | "partial" | "ready" {
  if (stale) return "stale";
  if (partial) return "partial";
  return "ready";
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
    return { fallback: { error: { reason, message: display_error(e) } } };
  }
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
      throw tool_error("not_found", "wrapper_missing", { symbol });
    }
    if (result.reason === "invalid_wrapper_address") {
      throw tool_error("not_found", "wrapper_invalid_address", { symbol });
    }
    throw tool_error("not_found", "wrapper_unavailable", { symbol });
  }
  const { wrapper, contract } = result;
  if (wrapper.asset.toLowerCase() !== position_address.toLowerCase()) {
    throw tool_error("invalid_argument", "wrapper_asset_mismatch", {
      wrapper: wrapper.address,
      asset: wrapper.asset,
      position: position_address,
      symbol,
    });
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

async function resolve_holder_target(
  ctx: McpContext,
  POOL: ethers.Contract,
  token: bigint,
  token_decimals: number,
  wrapped: boolean,
  symbol: string,
  position_address: string,
): Promise<HolderTarget> {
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
    return {
      address: wrapper.address,
      total_supply,
      total_supply_raw: wrapper.total_supply,
      wrapper,
      wrapper_meta: meta,
    };
  }
  const P = position_contract(ctx, position_address);
  const total_supply_raw = BigInt(await P.totalSupply() as bigint);
  return {
    address: position_address,
    total_supply: amount_of(total_supply_raw, token_decimals),
    total_supply_raw,
    wrapper: null,
    wrapper_meta: null,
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

function fallback_common(ctx: McpContext, args: FallbackContext) {
  const explorer_error = args.explorer_error;
  const fallback = explorer_error !== null;
  const explorer_fields = fallback ? { explorer_error } : {};
  const base = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    pool: args.pool,
    token: args.symbol,
    token_address: hex(args.token),
    mode: args.mode,
    wrapped: args.wrapped,
    contract: args.target_address,
    source: "rpc" as const,
    fallback,
    page: args.page,
    limit: args.limit,
  };
  return { base, explorer_fields };
}

function fallback_pending_output(
  ctx: McpContext,
  args: FallbackContext,
  snapshot: HolderIndexSnapshot,
) {
  const { base, explorer_fields } = fallback_common(ctx, args);
  const status = snapshot.status === "error" ? "error" : "indexing";
  const reason = status === "error"
    ? (snapshot.last_error?.reason ?? "index_failed")
    : "indexing";
  return {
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
  };
}

function fallback_ready_fields(
  ctx: McpContext,
  args: FallbackContext,
  snapshot: HolderIndexSnapshot,
  derived: {
    has_more: boolean;
    scan: Record<string, unknown>;
    fetched_at: string | null;
    cached: boolean;
    age_ms: number | null;
    stale: boolean;
    reason: string | null;
    partial: boolean;
  },
) {
  const { base, explorer_fields } = fallback_common(ctx, args);
  return {
    ...base,
    ...explorer_fields,
    status: snapshot_status(derived.partial, derived.stale),
    phase: snapshot.phase,
    partial: derived.partial,
    stale: derived.stale,
    reason: derived.reason,
    has_more: derived.has_more,
    last_error: snapshot.last_error,
    scan: derived.scan,
    fetched_at: derived.fetched_at,
    cached: derived.cached,
    age_ms: derived.age_ms,
    total_supply: args.total_supply,
    wrapper: args.wrapper_meta,
  };
}

async function fallback_ready_output(
  ctx: McpContext,
  args: FallbackContext,
  snapshot: HolderIndexSnapshot,
) {
  const start = (args.page - 1) * args.limit;
  const raw_rows = snapshot.holders!.slice(start, start + args.limit);
  const has_more = snapshot.holders!.length > start + raw_rows.length;
  const stale = snapshot.stale;
  const base = {
    has_more,
    scan: scan_meta(snapshot, true, null),
    fetched_at: snapshot.updated_at,
    cached: true,
    age_ms: snapshot_age_ms(ctx, snapshot),
    stale,
    reason: stale ? (snapshot.last_error?.reason ?? "stale_snapshot") : null,
  };

  if (args.wrapped && args.wrapper !== null && args.wrapper_meta !== null) {
    const { holders, conversion_failed } = await wrapped_rows(
      ctx,
      args.wrapper,
      raw_rows,
      args.token_decimals,
    );
    const partial = conversion_failed || snapshot.partial || stale;
    return {
      ...fallback_ready_fields(ctx, args, snapshot, { ...base, partial }),
      holders,
    };
  }

  const holders: HolderBalance[] = raw_rows.map((holder) => ({
    address: holder.address,
    balance: amount_of(holder.quantity, args.token_decimals),
    share: share_of(holder.quantity, BigInt(args.total_supply.raw)),
  }));
  const partial = snapshot.partial || stale;
  return {
    ...fallback_ready_fields(ctx, args, snapshot, { ...base, partial }),
    holders,
  };
}

async function fallback_output(
  ctx: McpContext,
  args: FallbackContext,
) {
  const snapshot = ctx.holders_index.request(args.target_address);
  if (snapshot.status !== "ready" || snapshot.holders === null) {
    return fallback_pending_output(ctx, args, snapshot);
  }
  return await fallback_ready_output(ctx, args, snapshot);
}

function routescan_ready_fields(
  ctx: McpContext,
  pool_name: string,
  symbol: string,
  token: bigint,
  args: GetHoldersArgs,
  target: HolderTarget,
  page_result: HolderPage,
  page: number,
  limit: number,
  partial: boolean,
) {
  return {
    chain_id: ctx.chain_id,
    run: ctx.run,
    pool: pool_name,
    token: symbol,
    token_address: hex(token),
    mode: args.mode,
    wrapped: args.wrapped === true,
    contract: target.address,
    source: "routescan" as const,
    status: partial ? "partial" as const : "ready" as const,
    fetched_at: new Date(page_result.fetched_at).toISOString(),
    cached: page_result.cached,
    age_ms: page_result.age_ms,
    page,
    limit,
    has_more: page_result.returned >= limit,
    partial,
    total_supply: target.total_supply,
    wrapper: target.wrapper_meta,
  };
}

async function routescan_output(
  ctx: McpContext,
  pool: { name: string; address: bigint },
  token: bigint,
  symbol: string,
  token_decimals: number,
  args: GetHoldersArgs,
  page: number,
  limit: number,
  source: "auto" | "routescan" | "rpc",
  target: HolderTarget,
) {
  const outcome = await holders_source(
    ctx,
    source,
    target.address,
    page,
    limit,
  );
  if ("fallback" in outcome) {
    return await fallback_output(ctx, {
      pool: pool.name,
      symbol,
      token,
      token_decimals,
      mode: args.mode,
      wrapped: args.wrapped === true,
      target_address: target.address,
      page,
      limit,
      total_supply: target.total_supply,
      wrapper: target.wrapper,
      wrapper_meta: target.wrapper_meta,
      explorer_error: outcome.fallback.error,
    });
  }
  const page_result = outcome.page;
  if (
    args.wrapped === true && target.wrapper !== null &&
    target.wrapper_meta !== null
  ) {
    const { holders, conversion_failed } = await wrapped_rows(
      ctx,
      target.wrapper,
      page_result.holders,
      token_decimals,
    );
    const partial = page_result.skipped > 0 || conversion_failed;
    return {
      ...routescan_ready_fields(
        ctx,
        pool.name,
        symbol,
        token,
        args,
        target,
        page_result,
        page,
        limit,
        partial,
      ),
      holders,
    };
  }
  const holders: HolderBalance[] = page_result.holders.map((holder) => ({
    address: holder.address,
    balance: amount_of(holder.quantity, token_decimals),
    share: share_of(holder.quantity, target.total_supply_raw),
  }));
  const partial = page_result.skipped > 0;
  return {
    ...routescan_ready_fields(
      ctx,
      pool.name,
      symbol,
      token,
      args,
      target,
      page_result,
      page,
      limit,
      partial,
    ),
    holders,
  };
}

/**
 * `get_holders` — top suppliers/borrowers from Routescan, with an on-demand
 * RPC log-index fallback and optional ERC-4626 wrapped position support.
 */
export async function get_holders(
  ctx: McpContext,
  args: GetHoldersArgs,
) {
  const limit = args.limit ?? DEFAULT_LIMIT;
  const page = args.page ?? 1;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw tool_error("invalid_argument", "holders_limit_range", {
      max: MAX_LIMIT,
    });
  }
  if (!Number.isInteger(page) || page < 1) {
    throw tool_error("invalid_argument", "holders_page_positive", {});
  }
  const wrapped = args.wrapped === true;
  if (wrapped && args.mode !== "supply") {
    throw tool_error(
      "invalid_argument",
      "holders_wrapped_supply_only",
      {},
    );
  }
  const source = args.source ?? "auto";
  if (source !== "auto" && source !== "routescan" && source !== "rpc") {
    throw tool_error("invalid_argument", "unknown_source", { source });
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
  const target = await resolve_holder_target(
    ctx,
    POOL,
    token,
    token_decimals,
    wrapped,
    symbol,
    position_address,
  );
  return await routescan_output(
    ctx,
    pool,
    token,
    symbol,
    token_decimals,
    args,
    page,
    limit,
    source,
    target,
  );
}

export const get_holders_tool = define_tool({
  run: get_holders,
  render: render_get_holders,
});
