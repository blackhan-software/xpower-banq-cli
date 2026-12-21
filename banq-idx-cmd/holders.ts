import { Decimal } from "decimal.js";
import { ethers } from "ethers";

import { ArgumentError } from "../arg/types.ts";
import {
  type HolderQueryFailure,
  resolve_holder_query,
  type ResolvedHolderQuery,
} from "../banq-idx/holders/query.ts";
import { run_holder_index } from "../banq-idx/holders/run.ts";
import type { HolderPage } from "../banq-idx/holders/routescan.ts";
import { IndexError } from "../banq-idx/engine/error.ts";
import type { IdxArgs } from "./args.ts";
import type { IdxCommandResult, IdxContext } from "./types.ts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const FALLBACK_EXPLORER_REASONS = new Set([
  "explorer_unavailable",
  "explorer_rate_limited",
  "timeout",
]);

export type IdxHoldersData = {
  chain_id: number;
  run: string;
  pool: string;
  pool_address: string;
  token: string;
  token_address: string;
  token_decimals: number;
  mode: "supply" | "borrow";
  wrapped: boolean;
  contract: string;
  decimals: number;
  source: "routescan" | "rpc";
  fetched_at?: string;
  cached?: boolean;
  age_ms?: number;
  partial?: boolean;
  has_more?: boolean;
  page: number;
  limit: number;
  total_supplied: { raw: string; value: string } | null;
  snapshot: {
    address: string;
    status: string;
    phase: string | null;
    partial: boolean;
    stale: boolean;
    from_block: number | null;
    deploy_block: number | null;
    indexed_to: number | null;
    head_block: number | null;
    holder_count: number | null;
    updated_at: string | null;
    last_error: { reason: string; message: string; at: string } | null;
  };
  holders: {
    address: string;
    raw: string;
    value: string;
    share: string | null;
  }[];
};

function query_failure_error(failure: HolderQueryFailure): ArgumentError {
  switch (failure.reason) {
    case "unknown_pool":
      return new ArgumentError(
        `unknown pool: ${failure.value}${
          failure.valid.length > 0
            ? ` (valid: ${failure.valid.join(", ")})`
            : ""
        }`,
      );
    case "unknown_token":
      return new ArgumentError(
        `unknown token: ${failure.value}${
          failure.valid.length > 0
            ? ` (valid: ${failure.valid.join(", ")})`
            : ""
        }`,
      );
    case "invalid_token_address":
      return new ArgumentError(`invalid token address: ${failure.value}`);
    case "wrapper_asset_mismatch":
      return new ArgumentError(
        `wrapper ${failure.wrapper} asset ${failure.asset} does not match position ${failure.position}`,
      );
    case "wrapper_missing":
      return new ArgumentError(`no wrapper for ${failure.symbol}`);
    case "wrapper_invalid_address":
      return new ArgumentError(`invalid wrapper address for ${failure.symbol}`);
    default:
      return new ArgumentError(`wrapper unavailable for ${failure.symbol}`);
  }
}

function share_of(quantity: bigint, total_supply: bigint): string | null {
  if (total_supply === 0n) return null;
  return new Decimal(quantity.toString())
    .div(total_supply.toString())
    .toFixed(6);
}

function render_holders(data: IdxHoldersData): string {
  const source = data.source === "routescan"
    ? ` source=routescan${data.cached ? " cached" : ""}`
    : " source=rpc";
  const lines = [
    `holders: ${data.token} ${data.mode}` +
    (data.wrapped ? " (wrapped)" : "") +
    ` pool=${data.pool} target=${data.contract}${source}`,
    `snapshot: status=${data.snapshot.status} phase=${
      data.snapshot.phase ?? "-"
    } holders=${data.snapshot.holder_count ?? "-"} range=${
      data.snapshot.from_block ?? "-"
    }..${data.snapshot.indexed_to ?? "-"} head=${
      data.snapshot.head_block ?? "-"
    }`,
  ];
  if (data.snapshot.last_error !== null) {
    lines.push(
      `last error: ${data.snapshot.last_error.reason}: ${data.snapshot.last_error.message}`,
    );
  }
  if (data.total_supplied !== null) {
    lines.push(`total supplied: ${data.total_supplied.value}`);
  }
  const offset = (data.page - 1) * data.limit;
  for (let i = 0; i < data.holders.length; i++) {
    const row = data.holders[i];
    lines.push(`${offset + i + 1}. ${row.address} ${row.value}`);
  }
  if (data.holders.length === 0) lines.push("(no holders on this page)");
  return lines.join("\n");
}

export async function holders(
  ctx: IdxContext,
  args: IdxArgs,
): Promise<IdxCommandResult> {
  const token = args.rest[0] ?? args.token;
  if (token === undefined || token.trim() === "") {
    throw new ArgumentError("holders: token is required");
  }
  if (args.mode === undefined) {
    throw new ArgumentError("holders: --mode=supply|borrow is required");
  }
  const wrapped = args.wrapped;
  if (wrapped && args.mode !== "supply") {
    throw new ArgumentError(
      "--wrapped is only supported with --mode=supply",
    );
  }
  const limit = args.limit ?? DEFAULT_LIMIT;
  if (limit > MAX_LIMIT) {
    throw new ArgumentError(
      `invalid limit: ${limit} (expected 1..${MAX_LIMIT})`,
    );
  }
  const page = args.page ?? 1;
  const registry = await ctx.call(() => ctx.registry());
  const resolved = await resolve_holder_query({
    provider: ctx.provider,
    run: ctx.run,
    registry,
    token,
    mode: args.mode,
    pool: args.pool,
    wrapped,
  });
  if (!resolved.ok) throw query_failure_error(resolved.failure);
  const query = resolved.query;
  if (ctx.routescan !== undefined) {
    try {
      const page_result = await ctx.call(() =>
        ctx.routescan!.list(query.target_address, page, limit)
      );
      return routescan_result(ctx, query, page, limit, page_result);
    } catch (e) {
      if (
        !(e instanceof IndexError) ||
        !FALLBACK_EXPLORER_REASONS.has(e.reason)
      ) {
        throw e;
      }
    }
  }
  return await rpc_result(ctx, args, query, page, limit);
}

function routescan_result(
  ctx: IdxContext,
  query: ResolvedHolderQuery,
  page: number,
  limit: number,
  page_result: HolderPage,
): IdxCommandResult {
  const total_supply = query.target_total_supply_raw;
  const rows = page_result.holders.map((holder) => ({
    address: holder.address,
    raw: holder.quantity.toString(),
    value: ethers.formatUnits(holder.quantity, query.decimals),
    share: share_of(holder.quantity, total_supply),
  }));
  const total_supplied = {
    raw: total_supply.toString(),
    value: ethers.formatUnits(total_supply, query.decimals),
  };
  const partial = page_result.skipped > 0;
  const updated_at = new Date(page_result.fetched_at).toISOString();
  const data: IdxHoldersData = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    pool: query.pool_name,
    pool_address: query.pool_address,
    token: query.token_symbol,
    token_address: query.token_address,
    token_decimals: query.token_decimals,
    mode: query.mode,
    wrapped: query.wrapped,
    contract: query.target_address,
    decimals: query.decimals,
    source: "routescan",
    fetched_at: updated_at,
    cached: page_result.cached,
    age_ms: page_result.age_ms,
    partial,
    has_more: page_result.returned >= limit,
    page,
    limit,
    total_supplied,
    snapshot: {
      address: query.target_address,
      status: partial ? "partial" : "ready",
      phase: "ready",
      partial,
      stale: false,
      from_block: null,
      deploy_block: null,
      indexed_to: null,
      head_block: null,
      holder_count: rows.length,
      updated_at,
      last_error: null,
    },
    holders: rows,
  };
  return {
    data: data as unknown as Record<string, unknown>,
    text: render_holders(data),
  };
}

async function rpc_result(
  ctx: IdxContext,
  args: IdxArgs,
  query: ResolvedHolderQuery,
  page: number,
  limit: number,
): Promise<IdxCommandResult> {
  const snapshot = await run_holder_index({
    provider: ctx.provider as ethers.Provider,
    chain_id: ctx.chain_id,
    address: query.target_address,
    timeout_ms: args.timeout,
  });
  const all_holders = snapshot.holders ?? [];
  const offset = (page - 1) * limit;
  const total_supply = snapshot.total_supplied === null
    ? null
    : BigInt(snapshot.total_supplied);
  const rows = all_holders.slice(offset, offset + limit).map((holder) => ({
    address: holder.address,
    raw: holder.quantity.toString(),
    value: ethers.formatUnits(holder.quantity, query.decimals),
    share: total_supply === null
      ? null
      : share_of(holder.quantity, total_supply),
  }));
  const total_supplied = total_supply === null ? null : {
    raw: total_supply.toString(),
    value: ethers.formatUnits(total_supply, query.decimals),
  };
  const data: IdxHoldersData = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    pool: query.pool_name,
    pool_address: query.pool_address,
    token: query.token_symbol,
    token_address: query.token_address,
    token_decimals: query.token_decimals,
    mode: query.mode,
    wrapped: query.wrapped,
    contract: query.target_address,
    decimals: query.decimals,
    source: "rpc",
    page,
    limit,
    total_supplied,
    snapshot: {
      address: snapshot.address,
      status: snapshot.status,
      phase: snapshot.phase,
      partial: snapshot.partial,
      stale: snapshot.stale,
      from_block: snapshot.from_block,
      deploy_block: snapshot.deploy_block,
      indexed_to: snapshot.indexed_to,
      head_block: snapshot.head_block,
      holder_count: snapshot.holder_count,
      updated_at: snapshot.updated_at,
      last_error: snapshot.last_error,
    },
    holders: rows,
  };
  return {
    data: data as unknown as Record<string, unknown>,
    text: render_holders(data),
  };
}
