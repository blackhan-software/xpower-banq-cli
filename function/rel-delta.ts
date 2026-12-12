import type { ethers } from "ethers";

/**
 * @returns average relative delta between bid/ask pairs
 */
export function relDelta(
  [lhs_bid, lhs_ask]: [
    bigint | null,
    bigint | null,
    ethers.CallExceptionError?,
  ],
  [rhs_bid, rhs_ask]: [
    bigint | null,
    bigint | null,
    ethers.CallExceptionError?,
  ],
  scale = 10n ** 18n, // fixed point scale
): number {
  if (lhs_bid === null || lhs_ask === null) {
    return Infinity;
  }
  if (rhs_bid === null || rhs_ask === null) {
    return Infinity;
  }
  // 2 * dif / sum in fixed point arithmetic
  const fpa = (lhs: bigint, rhs: bigint): number => {
    const dif = lhs > rhs ? lhs - rhs : rhs - lhs;
    const sum = lhs + rhs;
    if (sum === 0n) return 0;
    const fix = (2n * dif * scale) / sum;
    return Number(fix) / Number(scale);
  };
  return (fpa(rhs_bid, lhs_bid) + fpa(rhs_ask, lhs_ask)) / 2;
}
export default relDelta;
