import { symbolOf } from "../../env/registry.ts";
import { addressOf as x } from "../../function/address.ts";
import type { McpContext } from "../types.ts";
import { sanitize } from "./amounts.ts";
import { token_contract } from "./contracts.ts";

/**
 * @returns a CLI symbol for a token address, memoized
 */
export function symbol_of(ctx: McpContext, address: bigint): Promise<string> {
  return ctx.memo(`symbol:${address}`, async () => {
    const reg = await ctx.registry();
    const known = reg.byAddress.get(address);
    if (known !== undefined) return sanitize(known);
    const symbol = await symbolOf(token_contract(ctx, x(address)));
    return sanitize(symbol);
  });
}

/**
 * @returns token decimals, memoized (decimals are immutable)
 */
export function decimals_of(ctx: McpContext, address: bigint): Promise<number> {
  return ctx.memo(`decimals:${address}`, async () => {
    const value = await token_contract(ctx, x(address)).decimals();
    return Number(value);
  });
}

/**
 * @returns symbols for a list of token addresses, in order
 */
export async function symbols_of(
  ctx: McpContext,
  tokens: bigint[],
): Promise<string> {
  return (await Promise.all(tokens.map((t) => symbol_of(ctx, t)))).join(", ");
}
