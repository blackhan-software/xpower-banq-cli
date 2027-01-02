import { ethers } from "ethers";

import { fresh_of, param_of, stale_of } from "./contracts.ts";

/** `retwap(address,address)` selector, for the key its `limited` window uses. */
export const RETWAP_SELECTOR = ethers.id("retwap(address,address)").slice(
  0,
  10,
);

/** `refresh(address,address)` selector, for the key its delayed flow uses. */
export const REFRESH_SELECTOR = ethers.id("refresh(address,address)").slice(
  0,
  10,
);

export { fresh_of, stale_of };

/** @returns the `limitedOf` map key for an oracle direction. */
export function retwap_key(source: string, target: string): string {
  return ethers.solidityPackedKeccak256(
    ["bytes4", "address", "address"],
    [RETWAP_SELECTOR, source, target],
  );
}

/** @returns the `delayedOf` map key for a two-step refresh direction. */
export function refresh_key(source: string, target: string): string {
  return ethers.solidityPackedKeccak256(
    ["bytes4", "address", "address"],
    [REFRESH_SELECTOR, source, target],
  );
}

/** @returns the oracle's per-refresh limit parameter in seconds. */
export async function read_oracle_limit(
  oracle: ethers.Contract,
): Promise<number> {
  const slot = BigInt(await oracle.LIMIT_ID());
  return Number(await param_of(oracle, slot));
}

/** @returns the oracle's current refresh difficulty. */
export async function read_refresh_difficulty(
  oracle: ethers.Contract,
): Promise<bigint> {
  return BigInt(await oracle.refreshDifficulty());
}

export type OracleQuote = {
  quote: bigint;
  bid: bigint;
  ask: bigint;
  mid: bigint;
  spread_bps: number | null;
};

export function quote_metrics_of(bid: bigint, ask: bigint) {
  const mid = (bid + ask) / 2n;
  return {
    bid,
    ask,
    mid,
    spread_bps: mid > 0n ? Number((ask - bid) * 10_000n / mid) : null,
  };
}

/** @returns quote/bid/ask/mid/spread for one oracle direction. */
export async function read_oracle_quote(
  oracle: ethers.Contract,
  amount: bigint,
  source: string,
  target: string,
): Promise<OracleQuote> {
  const [quote, bid, ask] = await Promise.all([
    oracle.getQuote(amount, source, target) as Promise<bigint>,
    oracle.minQuote(amount, source, target) as Promise<bigint>,
    oracle.maxQuote(amount, source, target) as Promise<bigint>,
  ]);
  const quote_raw = BigInt(quote);
  const metrics = quote_metrics_of(BigInt(bid), BigInt(ask));
  return {
    quote: quote_raw,
    bid: metrics.bid,
    ask: metrics.ask,
    mid: metrics.mid,
    spread_bps: metrics.spread_bps,
  };
}

export type RetwapSampleRaw = { delta: number; pending: boolean };

/** @returns raw `limitedOf` state for a retwap key. */
export async function read_retwap_sample(
  oracle: ethers.Contract,
  source: string,
  target: string,
): Promise<RetwapSampleRaw> {
  const result = await oracle.limitedOf(
    retwap_key(source, target),
  ) as ethers.Result;
  return {
    delta: Number(result[0] ?? 0n),
    pending: Boolean(result[1]),
  };
}

export type DelayedSampleRaw = { delta: number; pending: boolean };

/** @returns raw `delayedOf` state for a refresh key. */
export async function read_delayed_sample(
  oracle: ethers.Contract,
  source: string,
  target: string,
): Promise<DelayedSampleRaw> {
  const result = await oracle.delayedOf(
    refresh_key(source, target),
  ) as ethers.Result;
  return {
    delta: Number(result[0] ?? 0n),
    pending: Boolean(result[1]),
  };
}
