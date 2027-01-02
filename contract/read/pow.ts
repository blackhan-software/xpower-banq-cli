import type { ethers } from "ethers";

/** @returns proof-of-work difficulty for supplying `amount` of `token`. */
export async function supply_difficulty_of(
  pool: ethers.Contract,
  token: string,
  amount: bigint,
): Promise<bigint> {
  return BigInt(await pool.supplyDifficultyOf(token, amount));
}

/** @returns proof-of-work difficulty for borrowing `amount` of `token`. */
export async function borrow_difficulty_of(
  pool: ethers.Contract,
  token: string,
  amount: bigint,
): Promise<bigint> {
  return BigInt(await pool.borrowDifficultyOf(token, amount));
}

/** @returns liquidation PoW difficulty for `partial_exp`. */
export async function liquidate_difficulty_of(
  pool: ethers.Contract,
  partial_exp: number,
): Promise<bigint> {
  return BigInt(await pool.liquidateDifficultyOf(partial_exp));
}

/** @returns proof-of-work difficulty for refreshing an oracle pair. */
export async function refresh_difficulty_of(
  oracle: ethers.Contract,
): Promise<bigint> {
  return BigInt(await oracle.refreshDifficulty());
}
