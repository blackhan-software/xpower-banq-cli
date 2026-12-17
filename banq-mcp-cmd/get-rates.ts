import { hex } from "./tool/amounts.ts";
import { AGGREGATE_CONCURRENCY, map_limit } from "./tool/concurrency.ts";
import { token_market } from "./tool/market.ts";
import { all_pools, resolve_pool, select_pool_tokens } from "./tool/pool.ts";
import type { McpContext, ToolOutput } from "./types.ts";

/**
 * `get_rates` — supply/borrow rates and utilization, per pool and token.
 */
export async function get_rates(
  ctx: McpContext,
  args: { pool?: string; token?: string },
): Promise<ToolOutput> {
  const pools = args.pool
    ? [await resolve_pool(ctx, args.pool)]
    : await all_pools(ctx);
  const aggregate = args.pool === undefined;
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
  const count = rows.reduce((n, p) => n + p.tokens.length, 0);
  const text = args.token
    ? `Rates for ${args.token.toUpperCase()} across ${rows.length} pool(s) at block ${block_number}`
    : `Rates for ${count} token market(s) across ${rows.length} pool(s) at block ${block_number}`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      block_number,
      pools: rows,
    },
  };
}
