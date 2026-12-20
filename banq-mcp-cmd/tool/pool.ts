import { ethers } from "ethers";

import type { Registry } from "../../env/registry.ts";
import { map_limit } from "../../function/map-limit.ts";
import { tool_error } from "../prompts/errors.ts";
import type { McpContext, PoolRef } from "../types.ts";
import { pool_contract } from "./contracts.ts";
import { AGGREGATE_CONCURRENCY } from "./concurrency.ts";
import { symbol_of, symbols_of } from "./token.ts";

export async function pool_metadata(
  ctx: McpContext,
  pool: PoolRef,
  reg: Registry,
) {
  const POOL = pool_contract(ctx, pool.address);
  const [token_addrs, oracle] = await Promise.all([
    POOL.tokens() as Promise<string[]>,
    POOL.oracle() as Promise<string>,
  ]);
  const oracle_name = reg.byAddress.get(BigInt(oracle)) ?? oracle;
  return {
    POOL,
    tokens: token_addrs.map((token) => BigInt(token)),
    oracle: { name: oracle_name, address: ethers.getAddress(oracle) },
  };
}

/**
 * @returns every configured pool, sorted by name
 */
export async function all_pools(ctx: McpContext): Promise<PoolRef[]> {
  const reg = await ctx.registry();
  return [...reg.pools.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, address]) => ({ name, address }));
}

/**
 * @returns the named pool, validated against the registry
 * @throws {McpError} `invalid_argument` naming the valid pools
 */
export async function resolve_pool(
  ctx: McpContext,
  name: string,
): Promise<PoolRef> {
  const reg = await ctx.registry();
  const key = name.toUpperCase();
  const address = reg.pools.get(key);
  if (address === undefined) {
    const valid = [...reg.pools.keys()].sort().join(", ");
    throw tool_error("invalid_argument", "unknown_pool", {
      pool: name,
      valid,
    });
  }
  return { name: key, address };
}

/**
 * Resolve the pool scope used by aggregate tools.
 *
 * @returns one pool when `name` is provided, otherwise every configured pool
 * with `aggregate: true`
 */
export async function resolve_pool_scope(
  ctx: McpContext,
  name?: string,
): Promise<{ pools: PoolRef[]; aggregate: boolean }> {
  if (name !== undefined && name !== "") {
    return { pools: [await resolve_pool(ctx, name)], aggregate: false };
  }
  return { pools: await all_pools(ctx), aggregate: true };
}

/**
 * Resolve a token symbol (or raw address) to one of the pool's tokens.
 *
 * @throws {McpError} `invalid_argument` when the token is not in the pool
 */
export async function resolve_pool_token(
  ctx: McpContext,
  tokens: bigint[],
  arg: string,
): Promise<bigint> {
  const reg: Registry = await ctx.registry();
  const wanted = arg.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(wanted)) {
    const address = BigInt(wanted);
    if (!tokens.some((t) => t === address)) {
      throw tool_error("invalid_argument", "token_not_in_pool", {
        token: wanted,
        valid: await symbols_of(ctx, tokens),
      });
    }
    return address;
  }
  const symbol = wanted.toUpperCase();
  const address = reg.tokens.get(symbol);
  if (address === undefined || !tokens.some((t) => t === address)) {
    throw tool_error("invalid_argument", "unknown_token", {
      token: arg,
      valid: await symbols_of(ctx, tokens),
    });
  }
  return address;
}

/**
 * Resolve the requested pool/token filter shared by aggregate tools.
 *
 * With no `token_arg`, returns every token in each pool. With a token filter,
 * skips pools that do not list the symbol; throws `invalid_argument` naming
 * the valid symbols when no pool matches.
 */
export async function select_pool_tokens(
  ctx: McpContext,
  pools: PoolRef[],
  token_arg?: string,
): Promise<{ pool: PoolRef; tokens: bigint[] }[]> {
  const valid_symbols = new Set<string>();
  const rows = await map_limit(
    pools,
    AGGREGATE_CONCURRENCY,
    async (pool) => {
      const POOL = pool_contract(ctx, pool.address);
      const tokens = (await POOL.tokens() as string[]).map((t) => BigInt(t));
      if (token_arg === undefined) {
        return { pool, tokens, matched: true };
      }
      for (
        const symbol of await Promise.all(tokens.map((t) => symbol_of(ctx, t)))
      ) {
        valid_symbols.add(symbol);
      }
      const token = await resolve_pool_token(ctx, tokens, token_arg).catch(
        () => undefined,
      );
      return {
        pool,
        tokens: token === undefined ? [] : [token],
        matched: token !== undefined,
      };
    },
  );
  const out = rows
    .filter((row) => row.matched)
    .map(({ pool, tokens }) => ({ pool, tokens }));
  if (token_arg !== undefined && out.length === 0) {
    throw tool_error("invalid_argument", "unknown_token", {
      token: token_arg,
      valid: [...valid_symbols].sort().join(", "),
    });
  }
  return out;
}
