import { ethers } from "ethers";

/**
 * Converts a bigint address to a checksummed hex string;
 * imported as `x` throughout banq-cli-cmd/ for brevity.
 *
 * @returns a string representation of the address
 */
export function addressOf(
  n: bigint,
): string {
  if (typeof n === "string") {
    n = BigInt(n);
  }
  return ethers.getAddress(
    `${n.toString(16).padStart(40, "0")}`,
  );
}
/**
 * Converts a bigint address to an abbreviated `0xABCD…1234` string;
 * imported as `y` throughout banq-cli-cmd/ for brevity.
 *
 * @returns an abbreviated string representation of the address
 */
export function abbressOf(
  n: bigint,
  ellipsis = 4,
): string {
  const address = addressOf(n);
  if (ellipsis > 0) {
    const suffix = address.slice(-ellipsis);
    const prefix = address.slice(2, 2 + ellipsis);
    return `0x${prefix}…${suffix}`;
  }
  return address;
}
