import { parseUnits } from "ethers";

import type { Mode } from "../arg/types.ts";
import {
  borrow_difficulty_of,
  liquidate_difficulty_of,
  supply_difficulty_of,
} from "../contract/read/pow.ts";
import { amount_of, hex } from "./tool/amounts.ts";
import { pool_contract } from "./tool/contracts.ts";
import { resolve_pool, resolve_pool_token } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import { define_tool } from "./tool/define.ts";
import { tool_error } from "./prompts/errors.ts";
import { render_get_pow_difficulty } from "./prompts/summary.ts";
import type { McpContext } from "./types.ts";

function parse_amount(text: string, decimals: number): bigint {
  let amount: bigint;
  try {
    amount = parseUnits(text, decimals);
  } catch {
    throw tool_error("invalid_argument", "invalid_amount_decimals", {
      decimals,
      amount: text,
    });
  }
  if (amount <= 0n) {
    throw tool_error("invalid_argument", "amount_not_positive", {});
  }
  return amount;
}

async function liquidate_result(
  ctx: McpContext,
  POOL: ReturnType<typeof pool_contract>,
  pool: { name: string; address: bigint },
  block_number: number,
  block_hash: string,
  partial_exp: number,
) {
  const difficulty = await ctx.call(
    () => liquidate_difficulty_of(POOL, partial_exp),
  );
  return {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    pool: { name: pool.name, address: hex(pool.address) },
    mode: "liquidate" as const,
    partial_exp,
    block_hash,
    difficulty: difficulty.toString(),
  };
}

async function token_difficulty_results(
  ctx: McpContext,
  POOL: ReturnType<typeof pool_contract>,
  amount_text: string,
  tokens: bigint[],
  mode: Mode,
) {
  return await Promise.all(
    tokens.map(async (token) => {
      const [symbol, decimals] = await Promise.all([
        symbol_of(ctx, token),
        decimals_of(ctx, token),
      ]);
      const amount = parse_amount(amount_text, decimals);
      const difficulty = mode === "supply"
        ? await supply_difficulty_of(POOL, hex(token), amount)
        : await borrow_difficulty_of(POOL, hex(token), amount);
      return {
        symbol,
        address: hex(token),
        decimals,
        amount: amount_of(amount, decimals),
        difficulty: difficulty.toString(),
      };
    }),
  );
}

/**
 * `get_pow_difficulty` — proof-of-work threshold plus the cached block hash.
 *
 * The getter is amount-sensitive: a larger `amount` needs less work, and
 * fractional amounts below 1 require proof-of-work that increases as the
 * amount shrinks. Amounts >= 1 require difficulty 0. `amount` is required and
 * must be positive for supply/borrow; liquidate uses `partial_exp` and ignores
 * `amount`.
 */
export async function get_pow_difficulty(
  ctx: McpContext,
  args: {
    pool: string;
    mode: Mode | "liquidate";
    token?: string;
    amount?: string;
    partial_exp?: number;
  },
) {
  const pool = await resolve_pool(ctx, args.pool);
  const POOL = pool_contract(ctx, pool.address);
  const [block_hash, block_number] = await Promise.all([
    POOL.blockHash() as Promise<string>,
    ctx.provider.getBlockNumber(),
  ]);
  const mode = args.mode;
  if (mode === "liquidate") {
    const partial_exp = args.partial_exp ?? 0;
    return await liquidate_result(
      ctx,
      POOL,
      pool,
      block_number,
      block_hash,
      partial_exp,
    );
  }
  if (args.amount === undefined) {
    throw tool_error("invalid_argument", "amount_required", {
      mode,
    });
  }
  const amount_text = args.amount;
  const aggregate = args.token === undefined;
  const rows = await ctx.call(async () => {
    const tokens = (await POOL.tokens() as string[]).map((t) => BigInt(t));
    const wanted = args.token
      ? [await resolve_pool_token(ctx, tokens, args.token)]
      : tokens;
    return await token_difficulty_results(
      ctx,
      POOL,
      amount_text,
      wanted,
      mode,
    );
  }, aggregate ? ctx.aggregate_timeout_ms : undefined);
  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    pool: { name: pool.name, address: hex(pool.address) },
    mode,
    amount: amount_text,
    block_hash,
    tokens: rows,
  };
  return structured;
}

export const get_pow_difficulty_tool = define_tool({
  run: get_pow_difficulty,
  render: render_get_pow_difficulty,
});
