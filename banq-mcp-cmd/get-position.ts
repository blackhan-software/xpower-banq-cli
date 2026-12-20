import type { ethers } from "ethers";

import { read_position_state } from "../contract/read/position.ts";
import { read_wrapper_position } from "../contract/read/wrapper.ts";
import { McpError } from "../banq-mcp/mcp-errors.ts";
import { map_limit } from "../function/map-limit.ts";
import { amount_of, hex, sanitize } from "./tool/amounts.ts";
import { AGGREGATE_CONCURRENCY } from "./tool/concurrency.ts";
import { pool_contract } from "./tool/contracts.ts";
import { resolve_pool_scope } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import { define_tool } from "./tool/define.ts";
import { tool_error } from "./prompts/errors.ts";
import { render_get_position } from "./prompts/summary.ts";
import type { Amount, McpContext, PoolRef } from "./types.ts";

type PositionProgress = {
  track: (label: string) => () => void;
  complete_pool: (name: string) => void;
  timeout_error: (
    timeout_ms: number,
    total: number,
  ) => ReturnType<typeof tool_error>;
};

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
  track?: (stage: string) => () => void,
): Promise<PositionRow> {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const end_metadata = track?.("token_metadata");
  let symbol: string;
  let decimals: number;
  try {
    [symbol, decimals] = await Promise.all([
      symbol_of(ctx, token),
      decimals_of(ctx, token),
    ]);
  } finally {
    end_metadata?.();
  }
  const end_state = track?.("position_state");
  const end_wrapper = track?.("wrapper");
  const [state, wrapped] = await Promise.all([
    read_position_state(
      ctx.provider,
      pool,
      ctx.run,
      token,
      user,
      now,
    ).finally(() => end_state?.()),
    wrapped_of(pool, token, user, decimals).finally(() => end_wrapper?.()),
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

function position_progress(): PositionProgress {
  const active = new Set<string>();
  const completed = new Set<string>();
  const track = (label: string): () => void => {
    active.add(label);
    return () => active.delete(label);
  };
  return {
    track,
    complete_pool: (name) => completed.add(name),
    timeout_error: (timeout_ms, total) => {
      const pending = [...active].sort().join(", ");
      return tool_error("timeout", "position_aggregate_timeout", {
        timeout_ms,
        completed: completed.size,
        total,
        active: pending,
      });
    },
  };
}

async function pool_positions(
  ctx: McpContext,
  pool: PoolRef,
  user: bigint,
  track: PositionProgress["track"],
) {
  const POOL = pool_contract(ctx, pool.address);
  const end_tokens = track(`${pool.name}:tokens`);
  let tokens: bigint[];
  try {
    tokens = (await POOL.tokens() as string[]).map((t) => BigInt(t));
  } finally {
    end_tokens();
  }
  const positions = await map_limit(
    tokens,
    AGGREGATE_CONCURRENCY,
    (token) =>
      position_row(
        ctx,
        POOL,
        token,
        user,
        (stage) => track(`${pool.name}:${hex(token)}:${stage}`),
      ),
  );
  return {
    pool: pool.name,
    address: hex(pool.address),
    tokens: positions,
  };
}

/**
 * `get_position` — per-token supply/borrow balances and locked depth.
 */
export async function get_position(
  ctx: McpContext,
  args: { user: string; pool?: string },
) {
  const user = BigInt(args.user);
  const account = hex(user);
  const { pools, aggregate } = await resolve_pool_scope(ctx, args.pool);
  const block_number = await ctx.provider.getBlockNumber();
  const progress = position_progress();
  let rows;
  try {
    rows = await ctx.call(
      async () =>
        await map_limit(pools, AGGREGATE_CONCURRENCY, async (pool) => {
          const row = await pool_positions(ctx, pool, user, progress.track);
          progress.complete_pool(pool.name);
          return row;
        }),
      aggregate ? ctx.aggregate_timeout_ms : undefined,
    );
  } catch (e) {
    if (
      aggregate && e instanceof McpError && e.reason === "timeout"
    ) {
      throw progress.timeout_error(ctx.aggregate_timeout_ms, pools.length);
    }
    throw e;
  }
  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    user: account,
    pools: rows,
  };
  return structured;
}

export const get_position_tool = define_tool({
  run: get_position,
  render: render_get_position,
});
