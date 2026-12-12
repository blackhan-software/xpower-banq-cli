import { ethers } from "ethers";

import { addressOf as x } from "../../function/address.ts";
import { U112_MAX } from "../../contract/read/contracts.ts";
import type { Amount, Cap, Headroom } from "../types.ts";

/**
 * @returns a checksummed address for a bigint address
 */
export function hex(address: bigint): string {
  return x(address);
}

/**
 * @returns a raw integer amount with its decimal rendering
 */
export function amount_of(raw: bigint, decimals: number): Amount {
  return {
    raw: raw.toString(),
    value: ethers.formatUnits(raw, decimals),
  };
}

/**
 * @returns a WAD-scaled (1e18) value with its decimal rendering
 */
export function wad_of(raw: bigint): Amount {
  return amount_of(raw, 18);
}

/**
 * @returns a cap result (`[limit, delta]`) with the unlimited sentinel resolved
 */
export function cap_of(result: ethers.Result, decimals: number): Cap {
  return cap_of_parts(
    BigInt(result[0] ?? 0n),
    Number(result[1] ?? 0n),
    decimals,
  );
}

/** @returns a cap from its raw limit and delta parts */
export function cap_of_parts(
  limit: bigint,
  delta: number,
  decimals: number,
): Cap {
  const unlimited = limit >= U112_MAX;
  return {
    raw: limit.toString(),
    value: unlimited ? null : ethers.formatUnits(limit, decimals),
    unlimited,
    delta_s: delta,
  };
}

/**
 * @returns the remaining capacity after `used`
 */
export function headroom_of(
  cap: Cap,
  used: bigint,
  decimals: number,
): Headroom {
  if (cap.unlimited) {
    return { raw: null, value: null, reason: "unlimited" };
  }
  const limit = BigInt(cap.raw);
  const left = limit > used ? limit - used : 0n;
  return {
    raw: left.toString(),
    value: ethers.formatUnits(left, decimals),
    reason: null,
  };
}

/**
 * @returns an ISO-8601 timestamp for unix `seconds`, or null for zero
 */
export function iso_of(seconds: bigint | number): string | null {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}

/**
 * Strip control characters and bound the length of attacker-controlled
 * on-chain strings (`symbol()`, `name()`, ACMA labels).
 */
export function sanitize(text: unknown, max = 64): string {
  const value = typeof text === "string" ? text : String(text);
  // deno-lint-ignore no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}
