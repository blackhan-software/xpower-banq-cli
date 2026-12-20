import { ethers } from "ethers";

import { cap_of, hex } from "./tool/amounts.ts";
import { pool_contract } from "./tool/contracts.ts";
import { all_pools } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import { define_tool } from "./tool/define.ts";
import { render_list_pools } from "./prompts/summary.ts";
import type { McpContext } from "./types.ts";

const AGGREGATE_TIMEOUT_MS = 30_000;

/**
 * `list_pools` — configured pools with tokens, oracle and caps.
 */
export async function list_pools(ctx: McpContext) {
  const reg = await ctx.registry();
  const pools = await all_pools(ctx);
  const block_number = await ctx.provider.getBlockNumber();
  const rows = await ctx.call(
    () =>
      Promise.all(
        pools.map(async (pool) => {
          const POOL = pool_contract(ctx, pool.address);
          const [token_addrs, oracle] = await Promise.all([
            POOL.tokens() as Promise<string[]>,
            POOL.oracle() as Promise<string>,
          ]);
          const tokens = await Promise.all(
            token_addrs.map(async (address) => {
              const token = BigInt(address);
              const [symbol, decimals, cap_s, cap_b] = await Promise.all([
                symbol_of(ctx, token),
                decimals_of(ctx, token),
                POOL.capSupply(hex(token)) as Promise<ethers.Result>,
                POOL.capBorrow(hex(token)) as Promise<ethers.Result>,
              ]);
              return {
                symbol,
                address: hex(token),
                decimals,
                cap_supply: cap_of(cap_s, decimals),
                cap_borrow: cap_of(cap_b, decimals),
              };
            }),
          );
          const oracle_name = reg.byAddress.get(BigInt(oracle)) ?? oracle;
          return {
            pool: pool.name,
            address: hex(pool.address),
            oracle: { name: oracle_name, address: ethers.getAddress(oracle) },
            tokens,
          };
        }),
      ),
    AGGREGATE_TIMEOUT_MS,
  );
  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    pools: rows,
  };
  return structured;
}

export const list_pools_tool = define_tool({
  run: list_pools,
  render: render_list_pools,
});
