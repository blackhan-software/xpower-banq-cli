import { ethers } from "ethers";

import {
  pool_contract,
  token_contract,
} from "../../contract/read/contracts.ts";
import type { RunVersion } from "../../contract/version.ts";
import type { Registry } from "../../env/registry.ts";
import { addressOf as x } from "../../function/address.ts";
import { ADDRESS_RX } from "../../function/validation.ts";
import { sanitize } from "../../function/sanitize.ts";
import { resolve_holder_target, type WrapperTarget } from "./target.ts";

export type HolderQueryFailure =
  | {
    reason: "unknown_pool" | "unknown_token";
    value: string;
    valid: string[];
  }
  | { reason: "invalid_token_address"; value: string }
  | import("./target.ts").HolderTargetFailure;

export type ResolvedHolderQuery = {
  pool_name: string;
  pool_address: string;
  token_address: string;
  token_symbol: string;
  token_decimals: number;
  mode: "supply" | "borrow";
  wrapped: boolean;
  target_address: string;
  target_total_supply_raw: bigint;
  wrapper: WrapperTarget | null;
  decimals: number;
};

export type HolderQueryResult =
  | { ok: true; query: ResolvedHolderQuery }
  | { ok: false; failure: HolderQueryFailure };

export type HolderQueryOptions = {
  provider: ethers.AbstractProvider;
  run: RunVersion;
  registry: Registry;
  token: string;
  mode: "supply" | "borrow";
  pool?: string;
  wrapped: boolean;
};

async function resolve_token(
  options: HolderQueryOptions,
  registry: Registry,
): Promise<
  | { ok: true; address: bigint; symbol: string }
  | { ok: false; failure: HolderQueryFailure }
> {
  const raw = options.token.trim();
  if (ADDRESS_RX.test(raw)) {
    let address: string;
    try {
      address = ethers.getAddress(raw);
    } catch {
      return {
        ok: false,
        failure: { reason: "invalid_token_address", value: options.token },
      };
    }
    const value = BigInt(address);
    const known = registry.byAddress.get(value);
    const symbol = known ??
      sanitize(
        String(
          await token_contract(options.provider, address).symbol() as string,
        ),
      );
    return { ok: true, address: value, symbol };
  }
  const symbol = raw.toUpperCase();
  const address = registry.tokens.get(symbol);
  if (address === undefined) {
    return {
      ok: false,
      failure: {
        reason: "unknown_token",
        value: options.token,
        valid: [...registry.tokens.keys()].sort(),
      },
    };
  }
  return { ok: true, address, symbol };
}

/**
 * Resolve a user token/pool/mode query into a concrete holder-index target.
 *
 * This is shared by CLI and diagnostic surfaces; it performs read-only
 * resolution and does not start any index work.
 */
export async function resolve_holder_query(
  options: HolderQueryOptions,
): Promise<HolderQueryResult> {
  const pool_name = (options.pool ?? "P000").toUpperCase();
  const pool_address = options.registry.pools.get(pool_name);
  if (pool_address === undefined) {
    return {
      ok: false,
      failure: {
        reason: "unknown_pool",
        value: options.pool ?? "P000",
        valid: [...options.registry.pools.keys()].sort(),
      },
    };
  }
  const token = await resolve_token(options, options.registry);
  if (!token.ok) return token;
  const POOL = pool_contract(options.provider, options.run, pool_address);
  const raw_position = options.mode === "supply"
    ? await POOL.supplyOf(x(token.address)) as string
    : await POOL.borrowOf(x(token.address)) as string;
  const position_address = ethers.getAddress(String(raw_position));
  const target_result = await resolve_holder_target({
    provider: options.provider,
    run: options.run,
    pool: POOL,
    token: token.address,
    wrapped: options.wrapped,
    symbol: token.symbol,
    position_address,
  });
  if (!target_result.ok) {
    return { ok: false, failure: target_result.failure };
  }
  const token_decimals = Number(
    await token_contract(options.provider, x(token.address))
      .decimals() as bigint,
  );
  const target = target_result.target;
  return {
    ok: true,
    query: {
      pool_name,
      pool_address: x(pool_address),
      token_address: x(token.address),
      token_symbol: token.symbol,
      token_decimals,
      mode: options.mode,
      wrapped: options.wrapped,
      target_address: target.address,
      target_total_supply_raw: target.total_supply_raw,
      wrapper: target.wrapper,
      decimals: target.wrapper?.decimals ?? token_decimals,
    },
  };
}
