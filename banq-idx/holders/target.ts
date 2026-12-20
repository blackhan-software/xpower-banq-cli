import type { ethers } from "ethers";

import { position_contract } from "../../contract/read/contracts.ts";
import { read_wrapper_info } from "../../contract/read/wrapper.ts";
import type { RunVersion } from "../../contract/version.ts";
import { sanitize } from "../../function/sanitize.ts";

export type WrapperTarget = {
  address: string;
  asset: string;
  symbol: string;
  decimals: number;
  total_supply: bigint;
  total_assets: bigint;
  contract: ethers.Contract;
};

export type HolderTarget = {
  address: string;
  total_supply_raw: bigint;
  wrapper: WrapperTarget | null;
};

export type HolderTargetFailure =
  | {
    reason:
      | "wrapper_missing"
      | "wrapper_invalid_address"
      | "wrapper_unavailable";
    symbol: string;
  }
  | {
    reason: "wrapper_asset_mismatch";
    wrapper: string;
    asset: string;
    position: string;
    symbol: string;
  };

export type HolderTargetResult =
  | { ok: true; target: HolderTarget }
  | { ok: false; failure: HolderTargetFailure };

export type HolderTargetOptions = {
  provider: ethers.ContractRunner;
  run: RunVersion;
  pool: ethers.Contract;
  token: bigint;
  wrapped: boolean;
  symbol: string;
  position_address: string;
};

/**
 * Resolve the holder index target for a pool token position or its wrapper.
 */
export async function resolve_holder_target(
  options: HolderTargetOptions,
): Promise<HolderTargetResult> {
  if (options.wrapped) {
    const result = await read_wrapper_info(options.pool, options.token);
    if (!result.ok) {
      if (result.reason === "no_wrapper") {
        return {
          ok: false,
          failure: { reason: "wrapper_missing", symbol: options.symbol },
        };
      }
      if (result.reason === "invalid_wrapper_address") {
        return {
          ok: false,
          failure: {
            reason: "wrapper_invalid_address",
            symbol: options.symbol,
          },
        };
      }
      return {
        ok: false,
        failure: { reason: "wrapper_unavailable", symbol: options.symbol },
      };
    }
    const { wrapper, contract } = result;
    if (
      wrapper.asset.toLowerCase() !== options.position_address.toLowerCase()
    ) {
      return {
        ok: false,
        failure: {
          reason: "wrapper_asset_mismatch",
          wrapper: wrapper.address,
          asset: wrapper.asset,
          position: options.position_address,
          symbol: options.symbol,
        },
      };
    }
    return {
      ok: true,
      target: {
        address: wrapper.address,
        total_supply_raw: wrapper.total_supply,
        wrapper: {
          address: wrapper.address,
          asset: wrapper.asset,
          symbol: sanitize(wrapper.symbol),
          decimals: wrapper.decimals,
          total_supply: wrapper.total_supply,
          total_assets: wrapper.total_assets,
          contract,
        },
      },
    };
  }
  const position = position_contract(
    options.provider,
    options.run,
    options.position_address,
  );
  const total_supply_raw = BigInt(await position.totalSupply() as bigint);
  return {
    ok: true,
    target: {
      address: options.position_address,
      total_supply_raw,
      wrapper: null,
    },
  };
}
