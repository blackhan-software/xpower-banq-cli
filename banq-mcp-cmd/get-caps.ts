import type { ethers } from "ethers";

import { cap_of, headroom_of, hex } from "./tool/amounts.ts";
import { AGGREGATE_CONCURRENCY, map_limit } from "./tool/concurrency.ts";
import { pool_contract } from "./tool/contracts.ts";
import { token_market } from "./tool/market.ts";
import { all_pools, resolve_pool, select_pool_tokens } from "./tool/pool.ts";
import type { McpContext, ToolOutput } from "./types.ts";

/**
 * `get_caps` — caps, usage and headroom, optionally per-user remaining room.
 */
export async function get_caps(
  ctx: McpContext,
  args: { pool?: string; token?: string; user?: string },
): Promise<ToolOutput> {
  const pools = args.pool
    ? [await resolve_pool(ctx, args.pool)]
    : await all_pools(ctx);
  const user = args.user !== undefined ? hex(BigInt(args.user)) : null;
  const aggregate = args.pool === undefined;
  const block_number = await ctx.provider.getBlockNumber();
  const rows = await ctx.call(async () => {
    const selected = await select_pool_tokens(ctx, pools, args.token);
    return await map_limit(
      selected,
      AGGREGATE_CONCURRENCY,
      async ({ pool, tokens }) => {
        const POOL = pool_contract(ctx, pool.address);
        const markets = await map_limit(
          tokens,
          AGGREGATE_CONCURRENCY,
          async (token) => {
            const m = await token_market(ctx, pool.address, token);
            const user_caps = user === null ? null : await Promise.all([
              POOL.capSupplyOf(user, hex(token)) as Promise<ethers.Result>,
              POOL.capBorrowOf(user, hex(token)) as Promise<ethers.Result>,
            ]);
            return {
              symbol: m.symbol,
              address: m.address,
              decimals: m.decimals,
              cap_supply: m.cap_supply,
              cap_borrow: m.cap_borrow,
              used_supply: m.used_supply,
              used_borrow: m.used_borrow,
              headroom_supply: headroom_of(
                m.cap_supply,
                BigInt(m.used_supply.raw),
                m.decimals,
              ),
              headroom_borrow: headroom_of(
                m.cap_borrow,
                BigInt(m.used_borrow.raw),
                m.decimals,
              ),
              user_cap_supply: user_caps === null
                ? null
                : cap_of(user_caps[0], m.decimals),
              user_cap_borrow: user_caps === null
                ? null
                : cap_of(user_caps[1], m.decimals),
            };
          },
        );
        return {
          pool: pool.name,
          address: hex(pool.address),
          tokens: markets,
        };
      },
    );
  }, aggregate ? ctx.aggregate_timeout_ms : undefined);
  const text = `Caps for ${rows.length} pool(s)${
    user === null ? "" : ` for ${user}`
  } at block ${block_number}`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      block_number,
      user,
      pools: rows,
    },
  };
}
