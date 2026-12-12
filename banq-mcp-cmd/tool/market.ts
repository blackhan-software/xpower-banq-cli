import { ethers } from "ethers";

import { read_token_market } from "../../contract/read/market.ts";
import type { McpContext, TokenMarket } from "../types.ts";
import { amount_of, cap_of_parts, hex } from "./amounts.ts";
import { pool_contract } from "./contracts.ts";
import { decimals_of, symbol_of } from "./token.ts";

/**
 * Snapshot of a token's market: caps, usage, utilization and model rates.
 */
export async function token_market(
  ctx: McpContext,
  pool_address: bigint,
  token: bigint,
): Promise<TokenMarket> {
  const POOL = pool_contract(ctx, pool_address);
  const [symbol, decimals, raw] = await Promise.all([
    symbol_of(ctx, token),
    decimals_of(ctx, token),
    read_token_market(ctx.provider, ctx.run, POOL, token),
  ]);
  return {
    symbol,
    address: hex(token),
    decimals,
    cap_supply: cap_of_parts(
      raw.cap_supply.limit,
      raw.cap_supply.delta_s,
      decimals,
    ),
    cap_borrow: cap_of_parts(
      raw.cap_borrow.limit,
      raw.cap_borrow.delta_s,
      decimals,
    ),
    used_supply: amount_of(raw.used_supply, decimals),
    used_borrow: amount_of(raw.used_borrow, decimals),
    utilization: amount_of(raw.utilization, 18),
    rate: {
      supply: raw.supply_rate,
      borrow: raw.borrow_rate,
      spread: ethers.formatUnits(raw.model.spread, 18),
      model: {
        base: raw.model.base.toString(),
        rate: raw.model.rate.toString(),
        spread: raw.model.spread.toString(),
        util_optimal: raw.model.util.toString(),
      },
    },
  };
}
