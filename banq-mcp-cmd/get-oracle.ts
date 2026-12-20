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
import {
  type OracleQuote,
  read_oracle_limit,
  read_oracle_quote,
  read_refresh_difficulty,
} from "../contract/read/oracle.ts";
import { error_reason } from "../banq-mcp/mcp-errors.ts";
import { amount_of, hex } from "./tool/amounts.ts";
import { pool_contract } from "./tool/contracts.ts";
import { resolve_pool, resolve_pool_token } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import { define_tool } from "./tool/define.ts";
import { error_parts } from "./tool/results.ts";
import { tool_error } from "./prompts/errors.ts";
import { render_get_oracle } from "./prompts/summary.ts";
import type { Amount, McpContext } from "./types.ts";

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

type OracleArgs = {
  pool?: string;
  oracle?: string;
  source?: string;
  target?: string;
};

type OracleTargets = {
  pool: { name: string; address: bigint };
  O: ethers.Contract;
  source: bigint;
  target: bigint;
  oracle_address: string;
  oracle_name: string;
};

type DirectionInput = {
  ctx: McpContext;
  O: ethers.Contract;
  source_address: string;
  target_address: string;
  amount: bigint;
  target_decimals: number;
  limit_s: number | null;
};

type MetaRead<T> = { value: T | null; reason: string | null };

async function resolve_oracle_targets(
  ctx: McpContext,
  args: OracleArgs,
): Promise<OracleTargets> {
  if (args.pool === undefined && args.oracle === undefined) {
    throw tool_error("invalid_argument", "oracle_arg_required", {});
  }
  if ((args.source === undefined) !== (args.target === undefined)) {
    throw tool_error("invalid_argument", "oracle_pair_required", {});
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
  const tokens = token_addrs.map((token) => BigInt(token));
  const [source, target] = args.source !== undefined
    ? [
      await resolve_pool_token(ctx, tokens, args.source),
      await resolve_pool_token(ctx, tokens, args.target!),
    ]
    : pick_pair(tokens);
  const oracle_name = reg.byAddress.get(BigInt(oracle_address)) ??
    oracle_address;
  return { pool, O, source, target, oracle_address, oracle_name };
}

async function read_meta<T>(
  ctx: McpContext,
  read: () => Promise<T>,
): Promise<MetaRead<T>> {
  try {
    return { value: await ctx.call(read), reason: null };
  } catch (e) {
    return { value: null, reason: error_reason(e) };
  }
}

function summarize_direction_flags(
  directions: Direction[],
  partial: boolean,
): {
  fresh: boolean | null;
  stale: boolean | null;
  feed_fresh: boolean | null;
  feed_stale: boolean | null;
} {
  if (partial) {
    return {
      fresh: null,
      stale: null,
      feed_fresh: null,
      feed_stale: null,
    };
  }
  const fresh = directions.some((direction) => direction.fresh === null)
    ? null
    : directions.every((direction) => direction.fresh === true);
  const stale = directions.some((direction) => direction.stale === null)
    ? (directions.some((direction) => direction.stale === true) ? true : null)
    : directions.some((direction) => direction.stale === true);
  const feed_known = directions.every((direction) =>
    direction.feed_fresh !== null && direction.feed_stale !== null
  );
  const feed_fresh = feed_known
    ? directions.every((direction) => direction.feed_fresh === true)
    : null;
  const feed_stale = feed_known
    ? directions.some((direction) => direction.feed_stale === true)
    : null;
  return { fresh, stale, feed_fresh, feed_stale };
}

/**
 * `get_oracle` — quotes, bid/ask, freshness and feed timestamp for a pool pair.
 */
export async function get_oracle(
  ctx: McpContext,
  args: OracleArgs,
) {
  const { pool, O, source, target, oracle_address, oracle_name } =
    await resolve_oracle_targets(ctx, args);
  const block_number = await ctx.provider.getBlockNumber();
  const now = Math.floor(Date.now() / 1000);
  if (
    args.pool !== undefined && args.oracle !== undefined &&
    args.oracle.toUpperCase() !== oracle_name.toUpperCase()
  ) {
    throw tool_error("invalid_argument", "oracle_pool_mismatch", {
      oracle: args.oracle.toUpperCase(),
      pool: pool.name,
      actual: oracle_name,
    });
  }

  const [limit_res, difficulty_res] = await Promise.all([
    read_meta(ctx, () => read_oracle_limit(O, ctx.run)),
    read_meta(ctx, () => read_refresh_difficulty(O)),
  ]);
  const meta: OracleMeta = {
    name: oracle_name,
    address: ethers.getAddress(oracle_address),
    limit_s: limit_res.value,
    limit_reason: limit_res.reason,
    refresh_difficulty: difficulty_res.value === null
      ? null
      : String(difficulty_res.value),
    refresh_difficulty_reason: difficulty_res.reason,
  };

  const directions = await ctx.call(() =>
    Promise.all([
      direction(ctx, O, source, target, now, meta.limit_s),
      direction(ctx, O, target, source, now, meta.limit_s),
    ])
  );
  const failures = directions.filter((direction) => direction.error !== null);
  const partial = failures.length > 0 &&
    failures.length < directions.length;
  if (failures.length === directions.length) {
    const first = failures[0].error!;
    const detail = failures.map((failure) =>
      `${failure.source.symbol}->${failure.target.symbol}: ${
        failure.error!.message
      }`
    ).join("; ");
    throw tool_error(first.reason, "oracle_quotes_failed", { detail });
  }
  const flags = summarize_direction_flags(directions, partial);
  const errors = failures.map((failure) => ({
    source: failure.source,
    target: failure.target,
    ...failure.error!,
  }));
  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    pool: { name: pool.name, address: hex(pool.address) },
    oracle: meta,
    fresh: flags.fresh,
    stale: flags.stale,
    feed_fresh: flags.feed_fresh,
    feed_stale: flags.feed_stale,
    partial,
    errors,
    directions,
  };
  return structured;
}

export const get_oracle_tool = define_tool({
  run: get_oracle,
  render: render_get_oracle,
});

function initial_direction(
  source_symbol: string,
  target_symbol: string,
  source_address: string,
  target_address: string,
  amount: Amount,
): Direction {
  return {
    source: { symbol: source_symbol, address: source_address },
    target: { symbol: target_symbol, address: target_address },
    amount,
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
}

function failed_sample(reason: unknown): OracleSample {
  const parts = error_parts(reason);
  return {
    sampled_at: null,
    age_seconds: null,
    pending: null,
    remaining_s: null,
    reason: parts.reason,
    error: parts.error,
  };
}

function apply_probe_results(
  base: Direction,
  fresh_result: PromiseSettledResult<boolean>,
  stale_result: PromiseSettledResult<boolean>,
  sample_result: PromiseSettledResult<OracleSample>,
): void {
  if (fresh_result.status === "fulfilled") {
    base.fresh = Boolean(fresh_result.value);
  }
  if (stale_result.status === "fulfilled") {
    base.stale = Boolean(stale_result.value);
  }
  if (sample_result.status === "fulfilled") {
    base.sample = sample_result.value;
  } else {
    base.sample = failed_sample(sample_result.reason);
  }
}

async function apply_quote_result(
  base: Direction,
  q: OracleQuote,
  input: DirectionInput,
): Promise<void> {
  base.quote = amount_of(q.quote, input.target_decimals);
  base.bid = amount_of(q.bid, input.target_decimals);
  base.ask = amount_of(q.ask, input.target_decimals);
  base.mid = amount_of(q.mid, input.target_decimals);
  base.spread_bps = q.spread_bps;
  base.feed = await feed_of(
    input.ctx,
    input.O,
    input.source_address,
    input.target_address,
    input.amount,
    input.target_decimals,
  );
  if (base.feed.age_seconds !== null && input.limit_s !== null) {
    base.feed_fresh = base.feed.age_seconds <= input.limit_s;
    base.feed_stale = base.feed.age_seconds > input.limit_s;
  }
  if (
    base.mid !== null && base.feed.mid !== null &&
    BigInt(base.feed.mid.raw) > 0n
  ) {
    base.oracle_vs_feed_pct = new Decimal(base.mid.raw)
      .minus(base.feed.mid.raw)
      .div(base.feed.mid.raw)
      .mul(100)
      .toFixed(6);
  }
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
  const base = initial_direction(
    source_symbol,
    target_symbol,
    source_address,
    target_address,
    amount_of(amount, source_decimals),
  );

  const [quote_result, fresh_result, stale_result, sample_result] =
    await Promise.allSettled([
      read_oracle_quote(O, amount, source_address, target_address),
      fresh_of(ctx, O, source_address, target_address),
      stale_of(ctx, O, source_address, target_address),
      sample_of(O, source_address, target_address, now, limit_s),
    ]);
  apply_probe_results(base, fresh_result, stale_result, sample_result);
  if (quote_result.status === "rejected") {
    base.error = direction_error(quote_result.reason, O.interface);
    return base;
  }
  try {
    await apply_quote_result(base, quote_result.value, {
      ctx,
      O,
      source_address,
      target_address,
      amount,
      target_decimals,
      limit_s,
    });
  } catch (e) {
    base.error = direction_error(e, O.interface);
  }
  return base;
}

function pick_pair(tokens: bigint[]): [bigint, bigint] {
  const [a, b] = tokens;
  if (a === undefined || b === undefined) {
    throw tool_error("invalid_argument", "oracle_pool_not_pair", {});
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
    throw tool_error("invalid_argument", "unknown_oracle", {
      oracle: name,
      valid: [...oracles.keys()].sort().join(", "),
    });
  }
  const pool_name = `P${key.slice(1)}`;
  const reg = await ctx.registry();
  const pool_address = reg.pools.get(pool_name);
  if (pool_address === undefined) {
    throw tool_error("invalid_argument", "oracle_no_pool", { oracle: key });
  }
  return { name: pool_name, address: pool_address };
}
