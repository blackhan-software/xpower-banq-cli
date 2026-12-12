import { Decimal } from "decimal.js";

import { read_health } from "../contract/read/position.ts";
import { amount_of, hex } from "./tool/amounts.ts";
import { pool_contract } from "./tool/contracts.ts";
import { all_pools, resolve_pool } from "./tool/pool.ts";
import type { McpContext, ToolOutput } from "./types.ts";

const AGGREGATE_TIMEOUT_MS = 30_000;

/**
 * `get_health` — weighted net asset value and health ratio for a user.
 */
export async function get_health(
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
      const health = await read_health(POOL, user);
      const supply = health.wnav_supply;
      const borrow = health.wnav_borrow;
      const ratio = borrow === 0n
        ? null
        : new Decimal(supply.toString()).div(borrow.toString()).toFixed(6);
      out.push({
        pool: pool.name,
        address: hex(pool.address),
        health: {
          wnav_supply: amount_of(supply, 18),
          wnav_borrow: amount_of(borrow, 18),
          ratio,
          ratio_reason: borrow === 0n ? "no_borrow" : null,
          healthy: supply >= borrow,
        },
      });
    }
    return out;
  }, aggregate ? AGGREGATE_TIMEOUT_MS : undefined);
  const unhealthy = rows.filter((p) => !p.health.healthy).map((p) => p.pool);
  const text = unhealthy.length === 0
    ? `${account} is healthy in all ${rows.length} pool(s) at block ${block_number}`
    : `${account} is unhealthy in ${
      unhealthy.join(", ")
    } at block ${block_number}`;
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
