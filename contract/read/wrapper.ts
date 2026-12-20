import { ethers } from "ethers";

import { wrapper_contract } from "./contracts.ts";
import { addressOf as x } from "../../function/address.ts";
import { is_zero_address } from "../../function/validation.ts";

export type WrapperFailure =
  | "wrapper_unavailable"
  | "no_wrapper"
  | "invalid_wrapper_address"
  | "read_failed";

export type WrapperRef = {
  address: string;
  delta_s: number;
  contract: ethers.Contract;
};

export type WrapperMeta = {
  address: string;
  asset: string;
  symbol: string;
  decimals: number;
  total_supply: bigint;
  total_assets: bigint;
  delta_s: number;
};

export type WrapperInfoResult =
  | { ok: true; wrapper: WrapperMeta; contract: ethers.Contract }
  | { ok: false; reason: WrapperFailure; cause?: unknown };

export type WrapperRefResult =
  | { ok: true; ref: WrapperRef }
  | { ok: false; reason: WrapperFailure; cause?: unknown };

export type WrapperPosition = {
  address: string;
  asset: string;
  symbol: string;
  decimals: number;
  shares: bigint;
  assets: bigint;
  total_assets: bigint;
  delta_s: number;
};

export type WrapperPositionResult =
  | { ok: true; wrapper: WrapperPosition }
  | { ok: false; reason: WrapperFailure; cause?: unknown };

/**
 * Resolve a pool token's ERC-4626 wrapper address without reading its state.
 */
export async function read_wrapper_ref(
  pool: ethers.Contract,
  token: bigint | string,
): Promise<WrapperRefResult> {
  let result: ethers.Result;
  try {
    result = await pool.wrapperOf(
      typeof token === "bigint" ? x(token) : token,
    ) as ethers.Result;
  } catch (e) {
    return { ok: false, reason: "wrapper_unavailable", cause: e };
  }
  const raw_address = String(result[0] ?? "");
  if (is_zero_address(raw_address)) {
    return { ok: false, reason: "no_wrapper" };
  }
  let address: string;
  try {
    address = ethers.getAddress(raw_address);
  } catch {
    return { ok: false, reason: "invalid_wrapper_address" };
  }
  return {
    ok: true,
    ref: {
      address,
      delta_s: Number(result[1] ?? 0n),
      contract: wrapper_contract(pool.runner!, address),
    },
  };
}

async function read_wrapper_common<R>(
  W: ethers.Contract,
  extra: Promise<R>,
) {
  const [asset_raw, symbol, decimals_raw, total_assets_raw, extra_value] =
    await Promise.all([
      W.asset() as Promise<string>,
      W.symbol() as Promise<string>,
      W.decimals() as Promise<bigint>,
      W.totalAssets() as Promise<bigint>,
      extra,
    ]);
  return {
    asset: ethers.getAddress(String(asset_raw)),
    symbol: String(symbol),
    decimals: Number(decimals_raw),
    total_assets: BigInt(total_assets_raw),
    extra: extra_value,
  };
}

/**
 * Read wrapper metadata (asset, symbol, decimals, totals) for a pool token.
 */
export async function read_wrapper_info(
  pool: ethers.Contract,
  token: bigint | string,
): Promise<WrapperInfoResult> {
  const ref_result = await read_wrapper_ref(pool, token);
  if (!ref_result.ok) return ref_result;
  const { ref } = ref_result;
  const W = ref.contract;
  try {
    const common = await read_wrapper_common(
      W,
      W.totalSupply() as Promise<bigint>,
    );
    return {
      ok: true,
      contract: W,
      wrapper: {
        address: ref.address,
        asset: common.asset,
        symbol: common.symbol,
        decimals: common.decimals,
        total_supply: BigInt(common.extra),
        total_assets: common.total_assets,
        delta_s: ref.delta_s,
      },
    };
  } catch (e) {
    return { ok: false, reason: "read_failed", cause: e };
  }
}

/**
 * Read a user's wrapped position for a pool token (shares and assets).
 */
export async function read_wrapper_position(
  pool: ethers.Contract,
  token: bigint | string,
  user: bigint | string,
): Promise<WrapperPositionResult> {
  const ref_result = await read_wrapper_ref(pool, token);
  if (!ref_result.ok) return ref_result;
  const { ref } = ref_result;
  const W = ref.contract;
  const user_address = typeof user === "bigint" ? x(user) : user;
  try {
    const common = await read_wrapper_common(
      W,
      W.balanceOf(user_address) as Promise<bigint>,
    );
    const shares = BigInt(common.extra);
    const assets_raw = shares === 0n
      ? 0n
      : BigInt(await W.convertToAssets(shares) as bigint);
    return {
      ok: true,
      wrapper: {
        address: ref.address,
        asset: common.asset,
        symbol: common.symbol,
        decimals: common.decimals,
        shares,
        assets: assets_raw,
        total_assets: common.total_assets,
        delta_s: ref.delta_s,
      },
    };
  } catch (e) {
    return { ok: false, reason: "read_failed", cause: e };
  }
}
