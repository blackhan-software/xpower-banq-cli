import type { ethers } from "ethers";

import type { RunVersion } from "../version.ts";
import { addressOf as x } from "../../function/address.ts";
import { pool_contract, position_contract } from "./contracts.ts";

export type Health = { wnav_supply: bigint; wnav_borrow: bigint };

export type LockValues = {
  total: bigint;
  depth: bigint;
  perma: bigint;
};

export type PositionState = {
  supply: bigint;
  borrow: bigint;
  supply_total: bigint;
  borrow_total: bigint;
  supply_lock: LockValues;
  borrow_lock: LockValues;
  pool_supply_lock: LockValues;
  pool_borrow_lock: LockValues;
};

export type PositionBalances = {
  supply: bigint;
  borrow: bigint;
  supply_position: string;
  borrow_position: string;
};

/** @returns weighted net asset value for `user` in a bound pool contract. */
export async function read_health(
  pool: ethers.Contract,
  user: bigint,
): Promise<Health> {
  const health = await pool.healthOf(x(user)) as Health;
  return {
    wnav_supply: BigInt(health.wnav_supply ?? 0n),
    wnav_borrow: BigInt(health.wnav_borrow ?? 0n),
  };
}

async function read_position_contracts(
  provider: ethers.ContractRunner,
  pool: ethers.Contract,
  run: RunVersion,
  token: bigint,
) {
  const [supply_position, borrow_position] = await Promise.all([
    pool.supplyOf(x(token)) as Promise<string>,
    pool.borrowOf(x(token)) as Promise<string>,
  ]);
  return {
    S: position_contract(provider, run, supply_position),
    B: position_contract(provider, run, borrow_position),
    supply_position,
    borrow_position,
  };
}

/** @returns principal supply/borrow balances and position addresses. */
export async function read_position_balances(
  provider: ethers.ContractRunner,
  pool: ethers.Contract,
  run: RunVersion,
  token: bigint,
  user: bigint,
): Promise<PositionBalances> {
  const { S, B, supply_position, borrow_position } =
    await read_position_contracts(provider, pool, run, token);
  const account = x(user);
  const [supply, borrow] = await Promise.all([
    S.balanceOf(account) as Promise<bigint>,
    B.balanceOf(account) as Promise<bigint>,
  ]);
  return {
    supply: BigInt(supply),
    borrow: BigInt(borrow),
    supply_position,
    borrow_position,
  };
}

function lock_values(result: ethers.Result): LockValues {
  return {
    total: BigInt(result[0] ?? 0n),
    depth: BigInt(result[1] ?? 0n),
    perma: BigInt(result[2] ?? 0n),
  };
}

/**
 * Read principal, interest-accrued totals and lock state for a user position.
 */
export async function read_position_state(
  provider: ethers.ContractRunner,
  pool: ethers.Contract,
  run: RunVersion,
  token: bigint,
  user: bigint,
  now_s: bigint,
): Promise<PositionState & PositionBalances> {
  const { S, B, supply_position, borrow_position } =
    await read_position_contracts(provider, pool, run, token);
  const account = x(user);
  const zero = x(0n);
  const [
    supply,
    borrow,
    supply_total,
    borrow_total,
    supply_lock,
    borrow_lock,
    pool_supply_lock,
    pool_borrow_lock,
  ] = await Promise.all([
    S.balanceOf(account) as Promise<bigint>,
    B.balanceOf(account) as Promise<bigint>,
    S.totalOf(account) as Promise<bigint>,
    B.totalOf(account) as Promise<bigint>,
    S.lockStateAt(account, now_s) as Promise<ethers.Result>,
    B.lockStateAt(account, now_s) as Promise<ethers.Result>,
    S.lockStateAt(zero, now_s) as Promise<ethers.Result>,
    B.lockStateAt(zero, now_s) as Promise<ethers.Result>,
  ]);
  return {
    supply: BigInt(supply),
    borrow: BigInt(borrow),
    supply_total: BigInt(supply_total),
    borrow_total: BigInt(borrow_total),
    supply_lock: lock_values(supply_lock),
    borrow_lock: lock_values(borrow_lock),
    pool_supply_lock: lock_values(pool_supply_lock),
    pool_borrow_lock: lock_values(pool_borrow_lock),
    supply_position,
    borrow_position,
  };
}

/** Convenience factory for a read-only pool binding. */
export function read_pool_contract(
  provider: ethers.ContractRunner,
  run: RunVersion,
  address: bigint | string,
): ethers.Contract {
  return pool_contract(provider, run, address);
}
