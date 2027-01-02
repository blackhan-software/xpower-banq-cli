import { type IHasher, KeccakHasher } from "@blackhan-software/wasm-miner";
import { solidityPacked } from "ethers";

type Options = Parameters<IHasher["reduce"]>[1];
const PERIOD_MS = 3_600_000; // PoW interval
export const U64_MAX = (1n << 64n) - 1n;
export const U64_SIZE = 1n << 64n;
export const NONCE_WINDOW = 65536n;

/**
 * Yield explicit inclusive nonce ranges of `width` values, starting at a
 * random u64 anchor and wrapping/splitting at `2^64 - 1` without gaps or
 * overlaps across complete cycles.
 */
export function* nonce_windows(
  anchor: bigint,
  width: bigint = NONCE_WINDOW,
): Generator<[start: bigint, end: bigint]> {
  if (width <= 0n || width > U64_SIZE) {
    throw new RangeError(`invalid nonce window: ${width}`);
  }
  const base = BigInt.asUintN(64, anchor);
  let offset = 0n;
  while (true) {
    const start = (base + offset) % U64_SIZE;
    const first_len = U64_SIZE - start;
    if (width <= first_len) {
      yield [start, start + width - 1n];
    } else {
      yield [start, U64_MAX];
      yield [0n, width - first_len - 1n];
    }
    offset = (offset + width) % U64_SIZE;
  }
}

export class Miner {
  async init(
    contract: bigint,
    address: bigint,
    block_hash: string,
    nonce_length: number,
  ) {
    const hasher = await KeccakHasher();
    const array = this.abi_encode(
      contract,
      address,
      block_hash,
      nonce_length,
    );
    return (options: Options) => hasher.reduce(array, options);
  }
  abi_encode(
    contract: bigint,
    address: bigint,
    block_hash: string,
    nonce_length: number,
  ) {
    const template = solidityPacked(
      ["uint160", "bytes32", "bytes"],
      [
        contract ^ address,
        block_hash,
        new Uint8Array(nonce_length),
      ],
    );
    return arrayify(template.slice(2));
  }
  static expired(timestamp: Date, now = new Date()) {
    return this.interval(now) > this.interval(timestamp);
  }
  static interval(now = new Date()) {
    return BigInt(Math.floor(now.getTime() / PERIOD_MS));
  }
}
function arrayify(data: string, list: number[] = []) {
  for (let i = 0; i < data.length; i += 2) {
    list.push(parseInt(data.substring(i, i + 2), 16));
  }
  return new Uint8Array(list);
}
export default Miner;
