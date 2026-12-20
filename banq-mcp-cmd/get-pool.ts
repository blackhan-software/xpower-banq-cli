import { hex } from "./tool/amounts.ts";
import { token_market } from "./tool/market.ts";
import { pool_metadata, resolve_pool } from "./tool/pool.ts";
import { define_tool } from "./tool/define.ts";
import { render_get_pool } from "./prompts/summary.ts";
import type { McpContext } from "./types.ts";

/**
 * `get_pool` — full market snapshot for one pool.
 */
export async function get_pool(
  ctx: McpContext,
  args: { pool: string },
) {
  const pool = await resolve_pool(ctx, args.pool);
  const reg = await ctx.registry();
  const block_number = await ctx.provider.getBlockNumber();
  const metadata = await pool_metadata(ctx, pool, reg);
  const tokens = await ctx.call(() =>
    Promise.all(
      metadata.tokens.map((token) => token_market(ctx, pool.address, token)),
    )
  );
  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    pool: { name: pool.name, address: hex(pool.address) },
    oracle: metadata.oracle,
    tokens,
  };
  return structured;
}

export const get_pool_tool = define_tool({
  run: get_pool,
  render: render_get_pool,
});
