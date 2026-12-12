import { ethers } from "ethers";

import { hex } from "./tool/amounts.ts";
import { pool_contract } from "./tool/contracts.ts";
import { token_market } from "./tool/market.ts";
import { resolve_pool } from "./tool/pool.ts";
import type { McpContext, ToolOutput } from "./types.ts";

/**
 * `get_pool` — full market snapshot for one pool.
 */
export async function get_pool(
  ctx: McpContext,
  args: { pool: string },
): Promise<ToolOutput> {
  const pool = await resolve_pool(ctx, args.pool);
  const reg = await ctx.registry();
  const POOL = pool_contract(ctx, pool.address);
  const block_number = await ctx.provider.getBlockNumber();
  const [token_addrs, oracle] = await Promise.all([
    POOL.tokens() as Promise<string[]>,
    POOL.oracle() as Promise<string>,
  ]);
  const tokens = await ctx.call(() =>
    Promise.all(
      token_addrs.map((t) => token_market(ctx, pool.address, BigInt(t))),
    )
  );
  const oracle_name = reg.byAddress.get(BigInt(oracle)) ?? oracle;
  const text =
    `Pool ${pool.name}: ${tokens.length} token(s), oracle ${oracle_name}, block ${block_number}`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      block_number,
      pool: { name: pool.name, address: hex(pool.address) },
      oracle: { name: oracle_name, address: ethers.getAddress(oracle) },
      tokens,
    },
  };
}
