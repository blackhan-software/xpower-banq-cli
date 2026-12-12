import { ethers } from "ethers";
import { Decimal } from "decimal.js";

import {
  aggregator_contract,
  oracle_contract,
} from "../contract/read/contracts.ts";
import {
  fresh_of as read_fresh_of,
  read_oracle_quote,
  read_retwap_sample,
  stale_of as read_stale_of,
} from "../contract/read/oracle.ts";
import {
  error_message,
  error_reason,
  McpError,
} from "../banq-mcp/mcp-errors.ts";
import { amount_of, hex, iso_of, sanitize } from "./tool/amounts.ts";
import { feed_contract, param_of, pool_contract } from "./tool/contracts.ts";
import { resolve_pool, resolve_pool_token } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import type { Amount, McpContext, ToolOutput } from "./types.ts";

type DirectionFailure = {
  reason: string;
  message: string;
  error: string | null;
  selector: string | null;
};

type FeedInfo = {
  address: string | null;
  updated_at: string | null;
  age_seconds: number | null;
  answer: string | null;
  reason: string | null;
  error?: string | null;
  delta_s: number | null;
  bid: Amount | null;
  ask: Amount | null;
  mid: Amount | null;
  spread_bps: number | null;
  quote_reason: string | null;
  quote_error?: string | null;
};

type OracleSample = {
  sampled_at: string | null;
  age_seconds: number | null;
  pending: boolean | null;
  remaining_s: number | null;
  reason: string | null;
  error?: string | null;
};

type Direction = {
  source: { symbol: string; address: string };
  target: { symbol: string; address: string };
  amount: Amount;
  quote: Amount | null;
  bid: Amount | null;
  ask: Amount | null;
  mid: Amount | null;
  spread_bps: number | null;
  fresh: boolean | null;
  stale: boolean | null;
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

async function fresh_of(
  ctx: McpContext,
  O: ethers.Contract,
  source: string,
  target: string,
): Promise<boolean> {
  return await read_fresh_of(O, ctx.run, source, target);
}

async function stale_of(
  ctx: McpContext,
  O: ethers.Contract,
  source: string,
  target: string,
): Promise<boolean> {
  const stale = await read_stale_of(O, ctx.run, source, target);
  if (stale === null) {
    throw new McpError(
      "unavailable_on_run",
      "stale() is unavailable on v11a",
    );
  }
  return stale;
}

async function sample_of(
  O: ethers.Contract,
  source: string,
  target: string,
  now: number,
  limit_s: number | null,
): Promise<OracleSample> {
  if (limit_s === null) {
    return {
      sampled_at: null,
      age_seconds: null,
      pending: null,
      remaining_s: null,
      reason: "limit_unavailable",
    };
  }
  try {
    const sample = await read_retwap_sample(O, source, target);
    const delta = sample.delta;
    const pending = sample.pending;
    const age = pending ? limit_s - delta : limit_s + delta;
    const stamp = now - age;
    if (stamp <= 0) {
      return {
        sampled_at: null,
        age_seconds: null,
        pending,
        remaining_s: pending ? Math.max(0, delta) : null,
        reason: "never_sampled",
      };
    }
    return {
      sampled_at: iso_of(BigInt(stamp)),
      age_seconds: Math.max(0, now - stamp),
      pending,
      remaining_s: pending ? Math.max(0, delta) : null,
      reason: null,
    };
  } catch (e) {
    return {
      sampled_at: null,
      age_seconds: null,
      pending: null,
      remaining_s: null,
      reason: error_reason(e),
      error: sanitize(error_message(e), 256),
    };
  }
}

function direction_error(
  e: unknown,
  iface: ethers.Interface,
): DirectionFailure {
  const data = error_data(e);
  let error: string | null = null;
  let message = error_message(e);
  if (data !== null) {
    try {
      const parsed = iface.parseError(data);
      if (parsed !== null) {
        error = `${parsed.name}(${parsed.args.map(String).join(", ")})`;
        message = error;
      }
    } catch {
      // Keep the human-readable error from errors.ts.
    }
  }
  return {
    reason: error_reason(e),
    message: sanitize(message, 256),
    error,
    selector: data !== null && data.length >= 10 ? data.slice(0, 10) : null,
  };
}

function error_data(e: unknown): string | null {
  const boxed = e as {
    data?: unknown;
    error?: { data?: unknown };
    info?: { error?: { data?: unknown } };
    revert?: { data?: unknown };
  };
  const candidates = [
    boxed?.data,
    boxed?.error?.data,
    boxed?.info?.error?.data,
    boxed?.revert?.data,
  ];
  for (const value of candidates) {
    if (typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value)) {
      return value;
    }
  }
  return null;
}

async function feed_of(
  ctx: McpContext,
  O: ethers.Contract,
  source: string,
  target: string,
  amount: bigint,
  target_decimals: number,
): Promise<FeedInfo> {
  let result: ethers.Result;
  try {
    result = await O.getFeed(source, target) as ethers.Result;
  } catch (e) {
    const msg = sanitize(error_message(e), 256);
    return {
      address: null,
      updated_at: null,
      age_seconds: null,
      answer: null,
      reason: "feed_unavailable",
      error: msg,
      delta_s: null,
      bid: null,
      ask: null,
      mid: null,
      spread_bps: null,
      quote_reason: "feed_unavailable",
      quote_error: msg,
    };
  }
  const raw_address = String(result[0] ?? "");
  const delta_s = result[1] === undefined || result[1] === null
    ? null
    : Number(result[1]);
  if (/^0x0{40}$/i.test(raw_address)) {
    return {
      address: null,
      updated_at: null,
      age_seconds: null,
      answer: null,
      reason: "no_feed",
      delta_s,
      bid: null,
      ask: null,
      mid: null,
      spread_bps: null,
      quote_reason: "no_feed",
    };
  }
  let address: string;
  try {
    address = ethers.getAddress(raw_address);
  } catch (e) {
    const msg = sanitize(error_message(e), 256);
    return {
      address: null,
      updated_at: null,
      age_seconds: null,
      answer: null,
      reason: "invalid_feed_address",
      error: msg,
      delta_s,
      bid: null,
      ask: null,
      mid: null,
      spread_bps: null,
      quote_reason: "invalid_feed_address",
      quote_error: msg,
    };
  }

  const F = feed_contract(ctx, address);
  const AGG = aggregator_contract(ctx.provider, address);
  const [quote_res, cum_res, agg_res] = await Promise.allSettled([
    F.getQuotes(amount) as Promise<ethers.Result>,
    F.getCumulative() as Promise<ethers.Result>,
    AGG.latestRoundData() as Promise<ethers.Result>,
  ]);

  let bid: Amount | null = null;
  let ask: Amount | null = null;
  let mid: Amount | null = null;
  let spread_bps: number | null = null;
  let quote_reason: string | null = null;
  let quote_error: string | null = null;
  if (quote_res.status === "fulfilled") {
    try {
      const b = BigInt(quote_res.value[0] ?? 0n);
      const a = BigInt(quote_res.value[1] ?? 0n);
      const m = (b + a) / 2n;
      bid = amount_of(b, target_decimals);
      ask = amount_of(a, target_decimals);
      mid = amount_of(m, target_decimals);
      spread_bps = m > 0n ? Number((a - b) * 10_000n / m) : null;
    } catch (e) {
      quote_reason = error_reason(e);
      quote_error = sanitize(error_message(e), 256);
    }
  } else {
    quote_reason = error_reason(quote_res.reason);
    quote_error = sanitize(error_message(quote_res.reason), 256);
  }

  const now = Math.floor(Date.now() / 1000);
  let updated_at: string | null = null;
  let age_seconds: number | null = null;
  let answer: string | null = null;
  let error: string | null = null;
  if (cum_res.status === "fulfilled") {
    const stamp = BigInt(cum_res.value[1] ?? 0n);
    updated_at = iso_of(stamp);
    if (updated_at !== null) {
      age_seconds = Math.max(0, now - Number(stamp));
    }
  }
  if (agg_res.status === "fulfilled") {
    answer = BigInt(agg_res.value.answer ?? 0n).toString();
    if (updated_at === null) {
      const stamp = BigInt(agg_res.value.updatedAt ?? 0n);
      updated_at = iso_of(stamp);
      if (updated_at !== null) {
        age_seconds = Math.max(0, now - Number(stamp));
      }
    }
  }
  const reason = updated_at === null ? "timestamp_unavailable" : null;
  if (reason !== null) {
    const msg = cum_res.status === "rejected"
      ? error_message(cum_res.reason)
      : agg_res.status === "rejected"
      ? error_message(agg_res.reason)
      : null;
    if (msg !== null) error = sanitize(msg, 256);
  }
  return {
    address,
    updated_at,
    age_seconds,
    answer,
    reason,
    ...(error === null ? {} : { error }),
    delta_s,
    bid,
    ask,
    mid,
    spread_bps,
    quote_reason,
    ...(quote_error === null ? {} : { quote_error }),
  };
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
