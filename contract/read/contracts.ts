import { ethers } from "ethers";

import type { RunVersion } from "../version.ts";
import { addressOf as x } from "../../function/address.ts";
import TOKEN_ABI from "../abi/erc20-abi.json" with { type: "json" };
import {
  caps_abi,
  oracle_abi,
  pool_abi,
  position_abi,
  vault_abi,
} from "../abi/abis.ts";

/** `type(uint112).max`; a cap at this value means "uncapped". */
export const U112_MAX = 2n ** 112n - 1n;
/** WAD scale used by rates, utilization and health. */
export const WAD = 10n ** 18n;

/** Position lock parameter IDs (`supervised/Position.sol`). */
export const LOCK_BONUS_ID = 0x20n;
export const LOCK_MALUS_ID = 0x40n;

/** Minimal ERC-4626 surface used by position wrappers. */
export const WRAPPER_ABI = [
  "function asset() view returns (address)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function convertToShares(uint256) view returns (uint256)",
];

/** Feed quote + cumulative-stamp surface (TraderJoe/LFJ style feeds). */
export const FEED_ABI = [
  "function getQuotes(uint256 amount) view returns (uint256 bid, uint256 ask)",
  "function getCumulative() view returns (uint256 cumulative, uint256 stamp)",
];

/** Chainlink-compatible aggregator surface used as a timestamp fallback. */
export const AGGREGATOR_ABI = [
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
];

export function pool_contract(
  provider: ethers.ContractRunner,
  run: RunVersion,
  address: bigint | string,
): ethers.Contract {
  return new ethers.Contract(
    typeof address === "bigint" ? x(address) : address,
    pool_abi(run),
    provider,
  );
}

export function caps_contract(
  provider: ethers.ContractRunner,
  run: RunVersion,
  address: bigint | string,
): ethers.Contract {
  return new ethers.Contract(
    typeof address === "bigint" ? x(address) : address,
    caps_abi(run),
    provider,
  );
}

export function position_contract(
  provider: ethers.ContractRunner,
  run: RunVersion,
  address: string,
): ethers.Contract {
  return new ethers.Contract(address, position_abi(run), provider);
}

export function vault_contract(
  provider: ethers.ContractRunner,
  run: RunVersion,
  address: string,
): ethers.Contract {
  return new ethers.Contract(address, vault_abi(run), provider);
}

export function oracle_contract(
  provider: ethers.ContractRunner,
  run: RunVersion,
  address: bigint | string,
): ethers.Contract {
  return new ethers.Contract(
    typeof address === "bigint" ? x(address) : address,
    oracle_abi(run),
    provider,
  );
}

export function token_contract(
  provider: ethers.ContractRunner,
  address: string,
): ethers.Contract {
  return new ethers.Contract(address, TOKEN_ABI, provider);
}

export function wrapper_contract(
  provider: ethers.ContractRunner,
  address: string,
): ethers.Contract {
  return new ethers.Contract(address, WRAPPER_ABI, provider);
}

export function feed_contract(
  provider: ethers.ContractRunner,
  address: string,
): ethers.Contract {
  return new ethers.Contract(address, FEED_ABI, provider);
}

export function aggregator_contract(
  provider: ethers.ContractRunner,
  address: string,
): ethers.Contract {
  return new ethers.Contract(address, AGGREGATOR_ABI, provider);
}

/**
 * Resolve a governance parameter across runs: v11a (`parameterOf`) and
 * v11b/v11c (`paramOf`).
 */
export async function param_of(
  contract: ethers.Contract,
  run: RunVersion,
  id: bigint | number,
): Promise<bigint> {
  const name = run === "v11a" ? "parameterOf" : "paramOf";
  return BigInt(await contract[name](id));
}

/**
 * @returns the oracle contract's independent `fresh()` predicate across runs:
 * v11a (`refreshed`) and v11b/v11c (`fresh`). Both `fresh` and `stale` can be
 * false at the same time; they are not complements.
 */
export async function fresh_of(
  contract: ethers.Contract,
  run: RunVersion,
  source: string,
  target: string,
): Promise<boolean> {
  if (run === "v11a") {
    return Boolean(await contract.refreshed(source, target));
  }
  return Boolean(await contract.fresh(source, target));
}

/**
 * @returns the oracle contract's independent `stale()` predicate across runs,
 * or null when the run has no `stale()` method (v11a).
 */
export async function stale_of(
  contract: ethers.Contract,
  run: RunVersion,
  source: string,
  target: string,
): Promise<boolean | null> {
  if (run === "v11a") return null;
  return Boolean(await contract.stale(source, target));
}
