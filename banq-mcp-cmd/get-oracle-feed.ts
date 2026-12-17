import { ethers } from "ethers";

import { aggregator_contract } from "../contract/read/contracts.ts";
import {
  fresh_of as read_fresh_of,
  read_retwap_sample,
  stale_of as read_stale_of,
} from "../contract/read/oracle.ts";
import {
  error_message,
  error_reason,
  McpError,
} from "../banq-mcp/mcp-errors.ts";
import { amount_of, iso_of, sanitize } from "./tool/amounts.ts";
import { feed_contract } from "./tool/contracts.ts";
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
    throw new McpError(
      "unavailable_on_run",
      "stale() is unavailable on v11a",
    );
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

export function direction_error(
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
