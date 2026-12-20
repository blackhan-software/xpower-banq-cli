import { Decimal } from "decimal.js";
import { ethers } from "ethers";

import { ArgumentError } from "../arg/types.ts";
import {
  type HolderQueryFailure,
  resolve_holder_query,
} from "../banq-idx/holders/query.ts";
import { run_holder_index } from "../banq-idx/holders/run.ts";
import type { IdxArgs } from "./args.ts";
import type { IdxCommandResult, IdxContext } from "./types.ts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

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
  const lines = [
    `holders: ${data.token} ${data.mode}` +
    (data.wrapped ? " (wrapped)" : "") +
    ` pool=${data.pool} target=${data.contract}`,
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
