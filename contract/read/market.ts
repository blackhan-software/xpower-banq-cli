import type { ethers } from "ethers";

import { addressOf as x } from "../../function/address.ts";
import { borrow_rate_by, type RateInfo, supply_rate_by } from "./rates.ts";
import type { Util } from "./types.ts";
import { position_contract, vault_contract } from "./contracts.ts";
import type { RunVersion } from "../version.ts";

export type { RateInfo };

type Model = {
  base?: bigint;
  rate?: bigint;
  spread?: bigint;
  util?: bigint;
};

/** @returns the position's rate model as a normalized RateInfo. */
export async function read_rate_model(
  position: ethers.Contract,
): Promise<RateInfo> {
  const model = await position.model() as Model;
  const m = model ?? {};
  return {
    base: BigInt(m.base ?? 0n),
    rate: BigInt(m.rate ?? 0n),
    spread: BigInt(m.spread ?? 0n),
    util: BigInt(m.util ?? 0n),
  };
}

export type CapRaw = { limit: bigint; delta_s: number };

export type TokenMarketRaw = {
  supply_position: string;
  borrow_position: string;
  vault: string;
  cap_supply: CapRaw;
  cap_borrow: CapRaw;
  used_supply: bigint;
  used_borrow: bigint;
  utilization: bigint;
  model: RateInfo;
  supply_rate: string;
  borrow_rate: string;
};

/** @returns raw market state for one pool token. */
export async function read_token_market(
  provider: ethers.ContractRunner,
  run: RunVersion,
  pool: ethers.Contract,
  token: bigint,
): Promise<TokenMarketRaw> {
  const [sp, bp, vs] = await Promise.all([
    pool.supplyOf(x(token)) as Promise<string>,
    pool.borrowOf(x(token)) as Promise<string>,
    pool.vaultOf(x(token)) as Promise<string>,
  ]);
  const S = position_contract(provider, run, sp);
  const B = position_contract(provider, run, bp);
  const V = vault_contract(provider, run, vs);
  const [cap_s, cap_b, model, util, supplied, borrowed] = await Promise.all([
    pool.capSupply(x(token)) as Promise<ethers.Result>,
    pool.capBorrow(x(token)) as Promise<ethers.Result>,
    read_rate_model(S),
    V.util() as Promise<bigint>,
    // Total supplied positions (the utilization denominator), not the vault's
    // idle/idle-plus-asset total; `V.totalAssets()` excludes outstanding borrows.
    S.totalSupply() as Promise<bigint>,
    B.totalSupply() as Promise<bigint>,
  ]);
  const current: Util = { meanValue: BigInt(util), timestamp: 0n };
  return {
    supply_position: sp,
    borrow_position: bp,
    vault: vs,
    cap_supply: {
      limit: BigInt(cap_s[0] ?? 0n),
      delta_s: Number(cap_s[1] ?? 0n),
    },
    cap_borrow: {
      limit: BigInt(cap_b[0] ?? 0n),
      delta_s: Number(cap_b[1] ?? 0n),
    },
    used_supply: BigInt(supplied),
    used_borrow: BigInt(borrowed),
    utilization: BigInt(util),
    model,
    supply_rate: supply_rate_by(current, model).toString(),
    borrow_rate: borrow_rate_by(current, model).toString(),
  };
}
