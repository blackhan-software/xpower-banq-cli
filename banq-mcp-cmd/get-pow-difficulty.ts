import { parseUnits } from "ethers";

import type { Mode } from "../arg/types.ts";
import {
  borrow_difficulty_of,
  liquidate_difficulty_of,
  supply_difficulty_of,
} from "../contract/read/pow.ts";
import { McpError } from "../banq-mcp/mcp-errors.ts";
import { amount_of, hex } from "./tool/amounts.ts";
import { pool_contract } from "./tool/contracts.ts";
import { resolve_pool, resolve_pool_token } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import type { McpContext, ToolOutput } from "./types.ts";

const AGGREGATE_TIMEOUT_MS = 30_000;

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
): Promise<ToolOutput> {
  const pool = await resolve_pool(ctx, args.pool);
  const POOL = pool_contract(ctx, pool.address);
  const [block_hash, block_number] = await Promise.all([
    POOL.blockHash() as Promise<string>,
    ctx.provider.getBlockNumber(),
  ]);
  if (args.mode === "liquidate") {
    const partial_exp = args.partial_exp ?? 0;
    const difficulty = await ctx.call(
      () => liquidate_difficulty_of(POOL, partial_exp),
    );
    return {
      text:
        `Liquidation PoW difficulty in ${pool.name} at partial_exp=${partial_exp} is ${difficulty} (block ${block_number})`,
      structured: {
        chain_id: ctx.chain_id,
        run: ctx.run,
        block_number,
        pool: { name: pool.name, address: hex(pool.address) },
        mode: args.mode,
        partial_exp,
        block_hash,
        difficulty: difficulty.toString(),
      },
    };
  }
  if (args.amount === undefined) {
    throw new McpError(
      "invalid_argument",
      `amount is required for ${args.mode}; pass the token amount in whole units`,
    );
  }
  const amount_text = args.amount;
  const aggregate = args.token === undefined;
  const rows = await ctx.call(async () => {
    const tokens = (await POOL.tokens() as string[]).map((t) => BigInt(t));
    const wanted = args.token
      ? [await resolve_pool_token(ctx, tokens, args.token)]
      : tokens;
    return await Promise.all(
      wanted.map(async (token) => {
        const [symbol, decimals] = await Promise.all([
          symbol_of(ctx, token),
          decimals_of(ctx, token),
        ]);
        const amount = parse_amount(amount_text, decimals);
        const difficulty = args.mode === "supply"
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
  }, aggregate ? AGGREGATE_TIMEOUT_MS : undefined);
  const text =
    `${args.mode} PoW difficulty in ${pool.name} for ${rows.length} token(s) at block ${block_number}`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      block_number,
      pool: { name: pool.name, address: hex(pool.address) },
      mode: args.mode,
      amount: amount_text,
      block_hash,
      tokens: rows,
    },
  };
}

function parse_amount(text: string, decimals: number): bigint {
  let amount: bigint;
  try {
    amount = parseUnits(text, decimals);
  } catch {
    throw new McpError(
      "invalid_argument",
      `invalid amount for ${decimals} decimals: ${text}`,
    );
  }
  if (amount <= 0n) {
    throw new McpError("invalid_argument", "amount must be greater than 0");
  }
  return amount;
}
