import { ethers } from "ethers";

import { aggregator_contract } from "../contract/read/contracts.ts";
import { is_zero_address } from "../function/validation.ts";
import {
  fresh_of as read_fresh_of,
  quote_metrics_of,
  read_retwap_sample,
  stale_of as read_stale_of,
} from "../contract/read/oracle.ts";
import { tool_error } from "./prompts/errors.ts";
import { amount_of, iso_of, sanitize } from "./tool/amounts.ts";
import { feed_contract } from "./tool/contracts.ts";
import { error_parts } from "./tool/results.ts";
import type { Amount, McpContext } from "./types.ts";

export type DirectionFailure = {
  reason: string;
  message: string;
  error: string | null;
  selector: string | null;
};

export type FeedInfo = {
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

export type OracleSample = {
  sampled_at: string | null;
  age_seconds: number | null;
  pending: boolean | null;
  remaining_s: number | null;
  reason: string | null;
  error?: string | null;
};

export async function fresh_of(
  ctx: McpContext,
  O: ethers.Contract,
  source: string,
  target: string,
): Promise<boolean> {
  return await read_fresh_of(O, ctx.run, source, target);
}

export async function stale_of(
  ctx: McpContext,
  O: ethers.Contract,
  source: string,
  target: string,
): Promise<boolean> {
  const stale = await read_stale_of(O, ctx.run, source, target);
  if (stale === null) {
    throw tool_error("unavailable_on_run", "stale_unavailable_v11a", {});
  }
  return stale;
}

export async function sample_of(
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
    const { reason, error } = error_parts(e);
    return {
      sampled_at: null,
      age_seconds: null,
      pending: null,
      remaining_s: null,
      reason,
      error,
    };
  }
}

export function direction_error(
  e: unknown,
  iface: ethers.Interface,
): DirectionFailure {
  const data = error_data(e);
  const parts = error_parts(e);
  let error: string | null = null;
  let message = parts.error;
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
    reason: parts.reason,
    message: sanitize(message, 256),
    error,
    selector: data !== null && data.length >= 10 ? data.slice(0, 10) : null,
  };
}

export function error_data(e: unknown): string | null {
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

function feed_failure(
  reason: string,
  error: string | undefined,
  delta_s: number | null = null,
): FeedInfo {
  return {
    address: null,
    updated_at: null,
    age_seconds: null,
    answer: null,
    reason,
    ...(error === undefined ? {} : { error }),
    delta_s,
    bid: null,
    ask: null,
    mid: null,
    spread_bps: null,
    quote_reason: reason,
    ...(error === undefined ? {} : { quote_error: error }),
  };
}

type FeedAddressResult =
  | { ok: true; address: string; delta_s: number | null }
  | { ok: false; info: FeedInfo };

function resolve_feed_address(result: ethers.Result): FeedAddressResult {
  const raw_address = String(result[0] ?? "");
  const delta_s = result[1] === undefined || result[1] === null
    ? null
    : Number(result[1]);
  if (is_zero_address(raw_address)) {
    return {
      ok: false,
      info: feed_failure("no_feed", undefined, delta_s),
    };
  }
  try {
    return {
      ok: true,
      address: ethers.getAddress(raw_address),
      delta_s,
    };
  } catch (e) {
    return {
      ok: false,
      info: feed_failure("invalid_feed_address", error_parts(e).error, delta_s),
    };
  }
}

type QuoteMetrics = {
  bid: Amount | null;
  ask: Amount | null;
  mid: Amount | null;
  spread_bps: number | null;
  quote_reason: string | null;
  quote_error: string | null;
};

function quote_metrics(
  quote_res: PromiseSettledResult<ethers.Result>,
  target_decimals: number,
): QuoteMetrics {
  const empty: QuoteMetrics = {
    bid: null,
    ask: null,
    mid: null,
    spread_bps: null,
    quote_reason: null,
    quote_error: null,
  };
  if (quote_res.status === "rejected") {
    const { reason, error } = error_parts(quote_res.reason);
    return { ...empty, quote_reason: reason, quote_error: error };
  }
  try {
    const metrics = quote_metrics_of(
      BigInt(quote_res.value[0] ?? 0n),
      BigInt(quote_res.value[1] ?? 0n),
    );
    return {
      bid: amount_of(metrics.bid, target_decimals),
      ask: amount_of(metrics.ask, target_decimals),
      mid: amount_of(metrics.mid, target_decimals),
      spread_bps: metrics.spread_bps,
      quote_reason: null,
      quote_error: null,
    };
  } catch (e) {
    const { reason, error } = error_parts(e);
    return { ...empty, quote_reason: reason, quote_error: error };
  }
}

type FeedTimestamp = {
  updated_at: string | null;
  age_seconds: number | null;
  answer: string | null;
  reason: string | null;
  error?: string;
};

function feed_timestamp(
  cum_res: PromiseSettledResult<ethers.Result>,
  agg_res: PromiseSettledResult<ethers.Result>,
  now: number,
): FeedTimestamp {
  let updated_at: string | null = null;
  let age_seconds: number | null = null;
  let answer: string | null = null;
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
  let error: string | undefined;
  if (reason !== null) {
    const msg = cum_res.status === "rejected"
      ? error_parts(cum_res.reason).error
      : agg_res.status === "rejected"
      ? error_parts(agg_res.reason).error
      : null;
    if (msg !== null) error = sanitize(msg, 256);
  }
  return {
    updated_at,
    age_seconds,
    answer,
    reason,
    ...(error === undefined ? {} : { error }),
  };
}

export async function feed_of(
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
    return feed_failure("feed_unavailable", error_parts(e).error);
  }
  const resolved = resolve_feed_address(result);
  if (!resolved.ok) return resolved.info;

  const F = feed_contract(ctx, resolved.address);
  const AGG = aggregator_contract(ctx.provider, resolved.address);
  const [quote_res, cum_res, agg_res] = await Promise.allSettled([
    F.getQuotes(amount) as Promise<ethers.Result>,
    F.getCumulative() as Promise<ethers.Result>,
    AGG.latestRoundData() as Promise<ethers.Result>,
  ]);
  const quote = quote_metrics(quote_res, target_decimals);
  const now = Math.floor(Date.now() / 1000);
  const timestamp = feed_timestamp(cum_res, agg_res, now);
  return {
    address: resolved.address,
    updated_at: timestamp.updated_at,
    age_seconds: timestamp.age_seconds,
    answer: timestamp.answer,
    reason: timestamp.reason,
    ...(timestamp.error === undefined ? {} : { error: timestamp.error }),
    delta_s: resolved.delta_s,
    bid: quote.bid,
    ask: quote.ask,
    mid: quote.mid,
    spread_bps: quote.spread_bps,
    quote_reason: quote.quote_reason,
    ...(quote.quote_error === null ? {} : { quote_error: quote.quote_error }),
  };
}
