import type { Registry } from "../../env/registry.ts";
import { McpError } from "../../banq-mcp/mcp-errors.ts";
import type { McpContext, PoolRef } from "../types.ts";
import { pool_contract } from "./contracts.ts";
import { AGGREGATE_CONCURRENCY, map_limit } from "./concurrency.ts";
import { symbol_of, symbols_of } from "./token.ts";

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
    throw new McpError(
      "invalid_argument",
      `unknown pool: ${name} (valid: ${valid})`,
    );
  }
  return { name: key, address };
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
      throw new McpError(
        "invalid_argument",
        `token ${wanted} is not in this pool (valid: ${await symbols_of(
          ctx,
          tokens,
        )})`,
      );
    }
    return address;
  }
  const symbol = wanted.toUpperCase();
  const address = reg.tokens.get(symbol);
  if (address === undefined || !tokens.some((t) => t === address)) {
    throw new McpError(
      "invalid_argument",
      `unknown token: ${arg} (valid: ${await symbols_of(ctx, tokens)})`,
    );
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
    throw new McpError(
      "invalid_argument",
      `unknown token: ${token_arg} (valid: ${
        [...valid_symbols].sort().join(", ")
      })`,
    );
  }
  return out;
}
