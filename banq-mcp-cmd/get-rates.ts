import { map_limit } from "../function/map-limit.ts";
import { hex } from "./tool/amounts.ts";
import { AGGREGATE_CONCURRENCY } from "./tool/concurrency.ts";
import { token_market } from "./tool/market.ts";
import { resolve_pool_scope, select_pool_tokens } from "./tool/pool.ts";
import { define_tool } from "./tool/define.ts";
import { render_get_rates } from "./prompts/summary.ts";
import type { McpContext } from "./types.ts";

/**
 * `get_rates` — supply/borrow rates and utilization, per pool and token.
 */
export async function get_rates(
  ctx: McpContext,
  args: { pool?: string; token?: string },
) {
  const { pools, aggregate } = await resolve_pool_scope(ctx, args.pool);
  const block_number = await ctx.provider.getBlockNumber();
  const rows = await ctx.call(async () => {
    const selected = await select_pool_tokens(ctx, pools, args.token);
    return await map_limit(
      selected,
      AGGREGATE_CONCURRENCY,
      async ({ pool, tokens }) => ({
        pool: pool.name,
        address: hex(pool.address),
        tokens: await map_limit(
          tokens,
          AGGREGATE_CONCURRENCY,
          (t) => token_market(ctx, pool.address, t),
        ),
      }),
    );
  }, aggregate ? ctx.aggregate_timeout_ms : undefined);
  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    pools: rows,
  };
  return structured;
}

export const get_rates_tool = define_tool({
  run: get_rates,
  render: render_get_rates,
});
