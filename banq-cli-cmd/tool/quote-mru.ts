import type { RunVersion } from "../../arg/types.ts";

/**
 * Decoded `Tick` payload of a `Refresh` event. Despite the `_log` suffix, the
 * fields hold the *linear*-space cache values written by `retwap` (`_tick_lin`);
 * `stamp` is the refresh (block) timestamp. From v12a `price` is a WAD
 * whole-token price.
 */
export type TickArgs = {
  price: bigint;
  spread: bigint;
  stamp: bigint;
};

export function quote_mru(
  quote: TickArgs,
  _run?: RunVersion,
): Record<string, bigint> {
  return {
    quote_mid: BigInt(quote.price),
    quote_rel: BigInt(quote.spread),
    quote_utc: BigInt(quote.stamp),
  };
}
