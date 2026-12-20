import { Decimal } from "decimal.js";

import { read_health } from "../contract/read/position.ts";
import { map_limit } from "../function/map-limit.ts";
import { amount_of, hex } from "./tool/amounts.ts";
import { AGGREGATE_CONCURRENCY } from "./tool/concurrency.ts";
import { pool_contract } from "./tool/contracts.ts";
import { resolve_pool_scope } from "./tool/pool.ts";
import { define_tool } from "./tool/define.ts";
import { render_get_health } from "./prompts/summary.ts";
import type { McpContext } from "./types.ts";

/**
 * `get_health` — weighted net asset value and health ratio for a user.
 */
export async function get_health(
  ctx: McpContext,
  args: { user: string; pool?: string },
) {
  const user = BigInt(args.user);
  const account = hex(user);
  const { pools, aggregate } = await resolve_pool_scope(ctx, args.pool);
  const block_number = await ctx.provider.getBlockNumber();
  const rows = await ctx.call(async () => {
    return await map_limit(pools, AGGREGATE_CONCURRENCY, async (pool) => {
      const POOL = pool_contract(ctx, pool.address);
      const health = await read_health(POOL, user);
      const supply = health.wnav_supply;
      const borrow = health.wnav_borrow;
      const ratio = borrow === 0n
        ? null
        : new Decimal(supply.toString()).div(borrow.toString()).toFixed(6);
      return {
        pool: pool.name,
        address: hex(pool.address),
        health: {
          wnav_supply: amount_of(supply, 18),
          wnav_borrow: amount_of(borrow, 18),
          ratio,
          ratio_reason: borrow === 0n ? "no_borrow" : null,
          healthy: supply >= borrow,
        },
      };
    });
  }, aggregate ? ctx.aggregate_timeout_ms : undefined);
  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    user: account,
    pools: rows,
  };
  return structured;
}

export const get_health_tool = define_tool({
  run: get_health,
  render: render_get_health,
});
