import { ethers } from "ethers";

import { read_wrapper_info } from "../contract/read/wrapper.ts";

import { error_reason } from "../banq-mcp/mcp-errors.ts";
import { map_limit } from "../function/map-limit.ts";
import { amount_of, hex, sanitize } from "./tool/amounts.ts";
import { AGGREGATE_CONCURRENCY } from "./tool/concurrency.ts";
import { pool_contract, vault_contract } from "./tool/contracts.ts";
import { resolve_pool_scope, select_pool_tokens } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import { define_tool } from "./tool/define.ts";
import { error_parts } from "./tool/results.ts";
import { render_get_vault } from "./prompts/summary.ts";
import type { Amount, McpContext } from "./types.ts";

type VaultFeeInfo = {
  entry: Amount;
  entry_recipient: string;
  exit: Amount;
  exit_recipient: string;
  pol_fetchable_share: Amount;
};

type VaultInfo = {
  address: string;
  asset: string;
  share_symbol: string;
  share_decimals: number;
  total_assets: Amount;
  total_supply: Amount;
  util: Amount;
  fee: VaultFeeInfo | null;
  fee_reason: string | null;
  fee_error?: string;
  pol: Amount | null;
  pol_fetchable: Amount | null;
  pol_fetched: Amount | null;
  pol_reason: string | null;
  pol_error?: string;
};

type WrapperInfo = {
  address: string;
  asset: string;
  symbol: string;
  decimals: number;
  total_assets: Amount;
  total_supply: Amount;
  delta_s: number;
};

type VaultAddressResult =
  | { ok: true; address: string }
  | { ok: false; reason: string; error: string };

type VaultSnapshot = {
  vault: VaultInfo | null;
  reason: string | null;
  error?: string;
};

type FeeResult = {
  fee: VaultFeeInfo | null;
  fee_reason: string | null;
  fee_error?: string;
};

type PolResult = {
  pol: Amount | null;
  pol_fetchable: Amount | null;
  pol_fetched: Amount | null;
  pol_reason: string | null;
  pol_error?: string;
};

type PolReaders = {
  pol: () => Promise<bigint>;
  fetchable: () => Promise<bigint>;
  fetched: () => Promise<bigint>;
};

function snapshot_failure(reason: string, error: string): VaultSnapshot {
  return { vault: null, reason, error };
}

async function resolve_vault_address(
  pool: ethers.Contract,
  token: bigint,
): Promise<VaultAddressResult> {
  let raw_address: string;
  try {
    raw_address = String(await pool.vaultOf(hex(token)));
  } catch (e) {
    const parts = error_parts(e);
    return { ok: false, reason: parts.reason, error: parts.error };
  }
  try {
    return { ok: true, address: ethers.getAddress(raw_address) };
  } catch (e) {
    return {
      ok: false,
      reason: "invalid_vault_address",
      error: error_parts(e).error,
    };
  }
}

function pol_readers(V: ethers.Contract, run: McpContext["run"]): PolReaders {
  if (run === "v11a") {
    return {
      pol: () => V.pols() as Promise<bigint>,
      fetchable: () => V.polsHarvestable() as Promise<bigint>,
      fetched: () => V.polsHarvested() as Promise<bigint>,
    };
  }
  return {
    pol: () => V.pol() as Promise<bigint>,
    fetchable: () => V.polFetchable() as Promise<bigint>,
    fetched: () => V.polFetched() as Promise<bigint>,
  };
}

async function read_pol_value(read: () => Promise<bigint>): Promise<bigint> {
  return BigInt(await read());
}

function parse_vault_fee(raw: ethers.Result): VaultFeeInfo {
  return {
    entry: amount_of(BigInt(raw[0] ?? 0n), 18),
    entry_recipient: ethers.getAddress(String(raw[1] ?? "")),
    exit: amount_of(BigInt(raw[2] ?? 0n), 18),
    exit_recipient: ethers.getAddress(String(raw[3] ?? "")),
    pol_fetchable_share: amount_of(BigInt(raw[4] ?? 0n), 18),
  };
}

function read_vault_fee(
  fee_res: PromiseSettledResult<ethers.Result>,
): FeeResult {
  if (fee_res.status === "fulfilled") {
    try {
      return {
        fee: parse_vault_fee(fee_res.value),
        fee_reason: null,
      };
    } catch (e) {
      const parts = error_parts(e);
      return { fee: null, fee_reason: parts.reason, fee_error: parts.error };
    }
  }
  const parts = error_parts(fee_res.reason);
  return { fee: null, fee_reason: parts.reason, fee_error: parts.error };
}

function read_vault_pol(
  pol_res: PromiseSettledResult<bigint>,
  fetchable_res: PromiseSettledResult<bigint>,
  fetched_res: PromiseSettledResult<bigint>,
  token_decimals: number,
): PolResult {
  const amount = (res: PromiseSettledResult<bigint>) =>
    res.status === "fulfilled" ? amount_of(res.value, token_decimals) : null;
  let pol_reason: string | null = null;
  let pol_error: string | undefined;
  for (const res of [pol_res, fetchable_res, fetched_res]) {
    if (res.status === "rejected") {
      const parts = error_parts(res.reason);
      pol_reason = parts.reason;
      pol_error = parts.error;
      break;
    }
  }
  return {
    pol: amount(pol_res),
    pol_fetchable: amount(fetchable_res),
    pol_fetched: amount(fetched_res),
    pol_reason,
    ...(pol_error === undefined ? {} : { pol_error }),
  };
}

async function read_vault_snapshot(
  ctx: McpContext,
  address: string,
  token_decimals: number,
): Promise<VaultSnapshot> {
  const V = vault_contract(ctx, address);
  try {
    const [
      asset_raw,
      share_symbol,
      share_decimals_raw,
      total_assets_raw,
      total_supply_raw,
      util_raw,
    ] = await Promise.all([
      V.asset() as Promise<string>,
      V.symbol() as Promise<string>,
      V.decimals() as Promise<bigint>,
      V.totalAssets() as Promise<bigint>,
      V.totalSupply() as Promise<bigint>,
      V.util() as Promise<bigint>,
    ]);
    const share_decimals = Number(share_decimals_raw);
    const readers = pol_readers(V, ctx.run);

    const [fee_res, pol_res, fetchable_res, fetched_res] = await Promise
      .allSettled([
        V.fee() as Promise<ethers.Result>,
        read_pol_value(readers.pol),
        read_pol_value(readers.fetchable),
        read_pol_value(readers.fetched),
      ]);
    const fee_result = read_vault_fee(fee_res);
    const pol_result = read_vault_pol(
      pol_res,
      fetchable_res,
      fetched_res,
      token_decimals,
    );

    return {
      vault: {
        address,
        asset: ethers.getAddress(String(asset_raw)),
        share_symbol: sanitize(share_symbol),
        share_decimals,
        total_assets: amount_of(BigInt(total_assets_raw), token_decimals),
        total_supply: amount_of(BigInt(total_supply_raw), share_decimals),
        util: amount_of(BigInt(util_raw), 18),
        fee: fee_result.fee,
        fee_reason: fee_result.fee_reason,
        ...(fee_result.fee_error === undefined
          ? {}
          : { fee_error: fee_result.fee_error }),
        ...pol_result,
      },
      reason: null,
    };
  } catch (e) {
    const parts = error_parts(e);
    return snapshot_failure(parts.reason, parts.error);
  }
}

async function vault_snapshot(
  ctx: McpContext,
  pool: ethers.Contract,
  token: bigint,
  token_decimals: number,
): Promise<VaultSnapshot> {
  const resolved = await resolve_vault_address(pool, token);
  if (!resolved.ok) {
    return snapshot_failure(resolved.reason, resolved.error);
  }
  return await read_vault_snapshot(ctx, resolved.address, token_decimals);
}

async function wrapper_snapshot(
  pool: ethers.Contract,
  token: bigint,
  token_decimals: number,
): Promise<{ wrapper: WrapperInfo | null; reason: string | null }> {
  const result = await read_wrapper_info(pool, token);
  if (!result.ok) {
    const reason = (result.reason === "wrapper_unavailable" ||
        result.reason === "read_failed") && result.cause !== undefined
      ? error_reason(result.cause)
      : result.reason;
    return { wrapper: null, reason };
  }
  const w = result.wrapper;
  return {
    wrapper: {
      address: w.address,
      asset: w.asset,
      symbol: sanitize(w.symbol),
      decimals: w.decimals,
      total_assets: amount_of(w.total_assets, token_decimals),
      total_supply: amount_of(w.total_supply, w.decimals),
      delta_s: w.delta_s,
    },
    reason: null,
  };
}

/**
 * `get_vault` — vault accounting, fees, POL and wrapper state per token.
 */
export async function get_vault(
  ctx: McpContext,
  args: { pool?: string; token?: string },
) {
  const { pools, aggregate } = await resolve_pool_scope(ctx, args.pool);
  const block_number = await ctx.provider.getBlockNumber();
  const rows = await ctx.call(async () => {
    const selected = await select_pool_tokens(ctx, pools, args.token);
    return await map_limit(
      selected,
      AGGREGATE_CONCURRENCY,
      async ({ pool, tokens }) => {
        const POOL = pool_contract(ctx, pool.address);
        const token_rows = await map_limit(
          tokens,
          AGGREGATE_CONCURRENCY,
          async (token) => {
            const [symbol, decimals] = await Promise.all([
              symbol_of(ctx, token),
              decimals_of(ctx, token),
            ]);
            const [vault_result, wrapper_result] = await Promise.all([
              vault_snapshot(ctx, POOL, token, decimals),
              wrapper_snapshot(POOL, token, decimals),
            ]);
            return {
              symbol,
              address: hex(token),
              decimals,
              vault: vault_result.vault,
              vault_reason: vault_result.reason,
              wrapper: wrapper_result.wrapper,
              wrapper_reason: wrapper_result.reason,
            };
          },
        );
        return {
          pool: pool.name,
          address: hex(pool.address),
          tokens: token_rows,
        };
      },
    );
  }, aggregate ? ctx.aggregate_timeout_ms : undefined);
  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    pools: rows,
  };
  return structured;
}

export const get_vault_tool = define_tool({
  run: get_vault,
  render: render_get_vault,
});
