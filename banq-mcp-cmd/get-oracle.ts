import { ethers } from "ethers";
import { Decimal } from "decimal.js";
import {
  direction_error,
  type DirectionFailure,
  feed_of,
  type FeedInfo,
  fresh_of,
  type OracleSample,
  sample_of,
  stale_of,
} from "./get-oracle-feed.ts";

import { oracle_contract } from "../contract/read/contracts.ts";
import { read_oracle_quote } from "../contract/read/oracle.ts";
import {
  error_message,
  error_reason,
  McpError,
} from "../banq-mcp/mcp-errors.ts";
import { amount_of, hex, sanitize } from "./tool/amounts.ts";
import { param_of, pool_contract } from "./tool/contracts.ts";
import { resolve_pool, resolve_pool_token } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import type { Amount, McpContext, ToolOutput } from "./types.ts";

type Direction = {
  source: { symbol: string; address: string };
  target: { symbol: string; address: string };
  amount: Amount;
  quote: Amount | null;
  bid: Amount | null;
  ask: Amount | null;
  mid: Amount | null;
  spread_bps: number | null;
  /** Raw oracle contract `fresh()` predicate (v11a: `refreshed()`). */
  fresh: boolean | null;
  /** Raw oracle contract `stale()` predicate; independent of `fresh`. */
  stale: boolean | null;
  /** Feed age <= `oracle.limit_s`; separate from contract freshness. */
  feed_fresh: boolean | null;
  /** Feed age > `oracle.limit_s`; separate from contract staleness. */
  feed_stale: boolean | null;
  feed: FeedInfo | null;
  oracle_vs_feed_pct: string | null;
  sample: OracleSample | null;
  error: DirectionFailure | null;
};

type OracleMeta = {
  name: string;
  address: string;
  limit_s: number | null;
  limit_reason: string | null;
  refresh_difficulty: string | null;
  refresh_difficulty_reason: string | null;
};

/**
 * `get_oracle` — quotes, bid/ask, freshness and feed timestamp for a pool pair.
 */
export async function get_oracle(
  ctx: McpContext,
  args: { pool?: string; oracle?: string; source?: string; target?: string },
): Promise<ToolOutput> {
  if (args.pool === undefined && args.oracle === undefined) {
    throw new McpError(
      "invalid_argument",
      "pass either `pool` or `oracle`",
    );
  }
  if (
    (args.source === undefined) !== (args.target === undefined)
  ) {
    throw new McpError(
      "invalid_argument",
      "pass both `source` and `target`, or neither",
    );
  }
  const reg = await ctx.registry();
  const pool = args.pool !== undefined
    ? await resolve_pool(ctx, args.pool)
    : await pool_by_oracle(ctx, reg.oracles, args.oracle!);
  const POOL = pool_contract(ctx, pool.address);
  const [oracle_address, token_addrs] = await Promise.all([
    POOL.oracle() as Promise<string>,
    POOL.tokens() as Promise<string[]>,
  ]);
  const O = oracle_contract(ctx.provider, ctx.run, oracle_address);
  const tokens = token_addrs.map((t) => BigInt(t));
  const [source, target] = args.source !== undefined
    ? [
      await resolve_pool_token(ctx, tokens, args.source),
      await resolve_pool_token(ctx, tokens, args.target!),
    ]
    : pick_pair(tokens);
  const block_number = await ctx.provider.getBlockNumber();
  const now = Math.floor(Date.now() / 1000);
  const oracle_name = reg.byAddress.get(BigInt(oracle_address)) ??
    oracle_address;
  if (
    args.pool !== undefined && args.oracle !== undefined &&
    args.oracle.toUpperCase() !== oracle_name.toUpperCase()
  ) {
    throw new McpError(
      "invalid_argument",
      `oracle ${args.oracle.toUpperCase()} does not match pool ${pool.name} (uses ${oracle_name})`,
    );
  }

  const [limit_res, difficulty_res] = await Promise.all([
    ctx.call(async () => {
      const slot = BigInt(await O.LIMIT_ID());
      return Number(await param_of(ctx, O, slot));
    }).then((value) => ({ value: value as number | null, reason: null }))
      .catch((e) => ({
        value: null,
        reason: error_reason(e) as string | null,
      })),
    ctx.call(() => O.refreshDifficulty() as Promise<bigint>)
      .then((value) => ({
        value: String(value) as string | null,
        reason: null,
      }))
      .catch((e) => ({
        value: null,
        reason: error_reason(e) as string | null,
      })),
  ]);
  const meta: OracleMeta = {
    name: oracle_name,
    address: ethers.getAddress(oracle_address),
    limit_s: limit_res.value,
    limit_reason: limit_res.reason,
    refresh_difficulty: difficulty_res.value,
    refresh_difficulty_reason: difficulty_res.reason,
  };

  const directions = await ctx.call(() =>
    Promise.all([
      direction(ctx, O, source, target, now, meta.limit_s),
      direction(ctx, O, target, source, now, meta.limit_s),
    ])
  );
  const failures = directions.filter((d) => d.error !== null);
  const partial = failures.length > 0 && failures.length < directions.length;
  if (failures.length === directions.length) {
    const first = failures[0].error!;
    const detail = failures.map((d) =>
      `${d.source.symbol}->${d.target.symbol}: ${d.error!.message}`
    ).join("; ");
    throw new McpError(first.reason, `oracle quotes failed: ${detail}`);
  }
  const unknown_fresh = directions.some((d) => d.fresh === null);
  const unknown_stale = directions.some((d) => d.stale === null);
  const fresh = partial || unknown_fresh
    ? null
    : directions.every((d) => d.fresh === true);
  const stale = partial
    ? null
    : unknown_stale
    ? (directions.some((d) => d.stale === true) ? true : null)
    : directions.some((d) => d.stale === true);
  const feed_known = directions.every((d) =>
    d.feed_fresh !== null && d.feed_stale !== null
  );
  const feed_fresh = partial || !feed_known
    ? null
    : directions.every((d) => d.feed_fresh === true);
  const feed_stale = partial || !feed_known
    ? null
    : directions.some((d) => d.feed_stale === true);
  const errors = failures.map((d) => ({
    source: d.source,
    target: d.target,
    ...d.error!,
  }));
  const text =
    `Oracle ${oracle_name} for ${pool.name}: fresh=${fresh} stale=${stale}${
      partial ? " (partial)" : ""
    } at block ${block_number}`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      block_number,
      pool: { name: pool.name, address: hex(pool.address) },
      oracle: meta,
      fresh,
      stale,
      feed_fresh,
      feed_stale,
      partial,
      errors,
      directions,
    },
  };
}

async function direction(
  ctx: McpContext,
  O: ethers.Contract,
  source: bigint,
  target: bigint,
  now: number,
  limit_s: number | null,
): Promise<Direction> {
  const [source_symbol, target_symbol, source_decimals, target_decimals] =
    await Promise.all([
      symbol_of(ctx, source),
      symbol_of(ctx, target),
      decimals_of(ctx, source),
      decimals_of(ctx, target),
    ]);
  const amount = 10n ** BigInt(source_decimals);
  const source_address = hex(source);
  const target_address = hex(target);
  const base: Direction = {
    source: { symbol: source_symbol, address: source_address },
    target: { symbol: target_symbol, address: target_address },
    amount: amount_of(amount, source_decimals),
    quote: null,
    bid: null,
    ask: null,
    mid: null,
    spread_bps: null,
    fresh: null,
    stale: null,
    feed_fresh: null,
    feed_stale: null,
    feed: null,
    oracle_vs_feed_pct: null,
    sample: null,
    error: null,
  };

  const [quote_result, fresh_result, stale_result, sample_result] =
    await Promise.allSettled([
      read_oracle_quote(O, amount, source_address, target_address),
      fresh_of(ctx, O, source_address, target_address),
      stale_of(ctx, O, source_address, target_address),
      sample_of(O, source_address, target_address, now, limit_s),
    ]);
  if (fresh_result.status === "fulfilled") {
    base.fresh = Boolean(fresh_result.value);
  }
  if (stale_result.status === "fulfilled") {
    base.stale = Boolean(stale_result.value);
  }
  if (sample_result.status === "fulfilled") {
    base.sample = sample_result.value;
  } else {
    base.sample = {
      sampled_at: null,
      age_seconds: null,
      pending: null,
      remaining_s: null,
      reason: error_reason(sample_result.reason),
      error: sanitize(error_message(sample_result.reason), 256),
    };
  }
  if (quote_result.status === "rejected") {
    base.error = direction_error(quote_result.reason, O.interface);
    return base;
  }
  try {
    const q = quote_result.value;
    base.quote = amount_of(q.quote, target_decimals);
    base.bid = amount_of(q.bid, target_decimals);
    base.ask = amount_of(q.ask, target_decimals);
    base.mid = amount_of(q.mid, target_decimals);
    base.spread_bps = q.spread_bps;
    base.feed = await feed_of(
      ctx,
      O,
      source_address,
      target_address,
      amount,
      target_decimals,
    );
    if (base.feed.age_seconds !== null && limit_s !== null) {
      base.feed_fresh = base.feed.age_seconds <= limit_s;
      base.feed_stale = base.feed.age_seconds > limit_s;
    }
    if (
      base.mid !== null && base.feed?.mid !== null &&
      base.feed?.mid !== undefined && BigInt(base.feed.mid.raw) > 0n
    ) {
      base.oracle_vs_feed_pct = new Decimal(base.mid.raw)
        .minus(base.feed.mid.raw)
        .div(base.feed.mid.raw)
        .mul(100)
        .toFixed(6);
    }
  } catch (e) {
    base.error = direction_error(e, O.interface);
  }
  return base;
}

function pick_pair(tokens: bigint[]): [bigint, bigint] {
  const [a, b] = tokens;
  if (a === undefined || b === undefined) {
    throw new McpError(
      "invalid_argument",
      "pool does not have two tokens to quote",
    );
  }
  return [a, b];
}

async function pool_by_oracle(
  ctx: McpContext,
  oracles: ReadonlyMap<string, bigint>,
  name: string,
): Promise<{ name: string; address: bigint }> {
  const key = name.toUpperCase();
  if (!oracles.has(key)) {
    throw new McpError(
      "invalid_argument",
      `unknown oracle: ${name} (valid: ${
        [...oracles.keys()].sort().join(", ")
      })`,
    );
  }
  const pool_name = `P${key.slice(1)}`;
  const reg = await ctx.registry();
  const pool_address = reg.pools.get(pool_name);
  if (pool_address === undefined) {
    throw new McpError(
      "invalid_argument",
      `oracle ${key} is not associated with a configured pool; pass \`pool\` instead`,
    );
  }
  return { name: pool_name, address: pool_address };
}
