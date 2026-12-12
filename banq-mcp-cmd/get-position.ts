import type { ethers } from "ethers";

import { read_position_state } from "../contract/read/position.ts";
import { read_wrapper_position } from "../contract/read/wrapper.ts";
import { amount_of, hex, sanitize } from "./tool/amounts.ts";
import { pool_contract } from "./tool/contracts.ts";
import { all_pools, resolve_pool } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import type { Amount, McpContext, ToolOutput } from "./types.ts";

const AGGREGATE_TIMEOUT_MS = 30_000;

type Lock = {
  total: Amount;
  depth: Amount;
  perma: Amount;
};

type WrappedInfo = {
  address: string;
  asset: string;
  symbol: string;
  decimals: number;
  shares: Amount;
  assets: Amount;
  total_assets: Amount;
  delta_s: number;
};

type PositionRow = {
  symbol: string;
  address: string;
  decimals: number;
  supply: Amount;
  borrow: Amount;
  supply_total: Amount;
  borrow_total: Amount;
  supply_lock: Lock;
  borrow_lock: Lock;
  pool_lock: { supply: Lock; borrow: Lock };
  wrapped: WrappedInfo | null;
  wrapped_reason: string | null;
};

async function wrapped_of(
  pool: ethers.Contract,
  token: bigint,
  user: bigint,
  token_decimals: number,
): Promise<{ wrapped: WrappedInfo | null; reason: string | null }> {
  const result = await read_wrapper_position(pool, token, user);
  if (!result.ok) return { wrapped: null, reason: result.reason };
  const w = result.wrapper;
  return {
    wrapped: {
      address: w.address,
      asset: w.asset,
      symbol: sanitize(w.symbol),
      decimals: w.decimals,
      shares: amount_of(w.shares, w.decimals),
      assets: amount_of(w.assets, token_decimals),
      total_assets: amount_of(w.total_assets, token_decimals),
      delta_s: w.delta_s,
    },
    reason: null,
  };
}

async function position_row(
  ctx: McpContext,
  pool: ethers.Contract,
  token: bigint,
  user: bigint,
): Promise<PositionRow> {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const [symbol, decimals] = await Promise.all([
    symbol_of(ctx, token),
    decimals_of(ctx, token),
  ]);
  const [state, wrapped] = await Promise.all([
    read_position_state(ctx.provider, pool, ctx.run, token, user, now),
    wrapped_of(pool, token, user, decimals),
  ]);
  const lock_of = (lock: { total: bigint; depth: bigint; perma: bigint }) => ({
    total: amount_of(lock.total, decimals),
    depth: amount_of(lock.depth, decimals),
    perma: amount_of(lock.perma, decimals),
  });
  return {
    symbol,
    address: hex(token),
    decimals,
    supply: amount_of(state.supply, decimals),
    borrow: amount_of(state.borrow, decimals),
    supply_total: amount_of(state.supply_total, decimals),
    borrow_total: amount_of(state.borrow_total, decimals),
    supply_lock: lock_of(state.supply_lock),
    borrow_lock: lock_of(state.borrow_lock),
    pool_lock: {
      supply: lock_of(state.pool_supply_lock),
      borrow: lock_of(state.pool_borrow_lock),
    },
    wrapped: wrapped.wrapped,
    wrapped_reason: wrapped.reason,
  };
}

/**
 * `get_position` — per-token supply/borrow balances and locked depth.
 */
export async function get_position(
  ctx: McpContext,
  args: { user: string; pool?: string },
): Promise<ToolOutput> {
  const user = BigInt(args.user);
  const account = hex(user);
  const pools = args.pool
    ? [await resolve_pool(ctx, args.pool)]
    : await all_pools(ctx);
  const aggregate = args.pool === undefined;
  const block_number = await ctx.provider.getBlockNumber();
  const rows = await ctx.call(async () => {
    const out = [];
    for (const pool of pools) {
      const POOL = pool_contract(ctx, pool.address);
      const tokens = (await POOL.tokens() as string[]).map((t) => BigInt(t));
      const positions = await Promise.all(
        tokens.map((token) => position_row(ctx, POOL, token, user)),
      );
      out.push({
        pool: pool.name,
        address: hex(pool.address),
        tokens: positions,
      });
    }
    return out;
  }, aggregate ? AGGREGATE_TIMEOUT_MS : undefined);
  const count = rows.reduce((n, p) => n + p.tokens.length, 0);
  const text =
    `${count} position(s) for ${account} across ${rows.length} pool(s) at block ${block_number}`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      block_number,
      user: account,
      pools: rows,
    },
  };
}
