import { ethers } from "ethers";

import { read_wrapper_info } from "../contract/read/wrapper.ts";

import { error_message, error_reason } from "../banq-mcp/mcp-errors.ts";
import { amount_of, hex, sanitize } from "./tool/amounts.ts";
import { AGGREGATE_CONCURRENCY, map_limit } from "./tool/concurrency.ts";
import { pool_contract, vault_contract } from "./tool/contracts.ts";
import { all_pools, resolve_pool, select_pool_tokens } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import type { Amount, McpContext, ToolOutput } from "./types.ts";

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

async function read_uint(
  contract: ethers.Contract,
  name: string,
): Promise<bigint> {
  const methods = contract as unknown as Record<string, () => Promise<bigint>>;
  const fn = methods[name];
  if (fn === undefined) {
    throw new Error(`contract has no ${name} method`);
  }
  return BigInt(await methods[name]());
}

async function vault_snapshot(
  ctx: McpContext,
  pool: ethers.Contract,
  token: bigint,
  token_decimals: number,
): Promise<{
  vault: VaultInfo | null;
  reason: string | null;
  error?: string;
}> {
  let raw_address: string;
  try {
    raw_address = String(await pool.vaultOf(hex(token)));
  } catch (e) {
    return {
      vault: null,
      reason: error_reason(e),
      error: sanitize(error_message(e), 256),
    };
  }
  let address: string;
  try {
    address = ethers.getAddress(raw_address);
  } catch (e) {
    return {
      vault: null,
      reason: "invalid_vault_address",
      error: sanitize(error_message(e), 256),
    };
  }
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

    const [fee_res, pol_res, fetchable_res, fetched_res] = await Promise
      .allSettled([
        V.fee() as Promise<ethers.Result>,
        read_uint(
          V,
          ctx.run === "v11a" ? "pols" : "pol",
        ),
        read_uint(
          V,
          ctx.run === "v11a" ? "polsHarvestable" : "polFetchable",
        ),
        read_uint(
          V,
          ctx.run === "v11a" ? "polsHarvested" : "polFetched",
        ),
      ]);

    let fee: VaultFeeInfo | null = null;
    let fee_reason: string | null = null;
    let fee_error: string | undefined;
    if (fee_res.status === "fulfilled") {
      try {
        const raw = fee_res.value;
        fee = {
          entry: amount_of(BigInt(raw[0] ?? 0n), 18),
          entry_recipient: ethers.getAddress(String(raw[1] ?? "")),
          exit: amount_of(BigInt(raw[2] ?? 0n), 18),
          exit_recipient: ethers.getAddress(String(raw[3] ?? "")),
          pol_fetchable_share: amount_of(BigInt(raw[4] ?? 0n), 18),
        };
      } catch (e) {
        fee_reason = error_reason(e);
        fee_error = sanitize(error_message(e), 256);
      }
    } else {
      fee_reason = error_reason(fee_res.reason);
      fee_error = sanitize(error_message(fee_res.reason), 256);
    }

    const pol = pol_res.status === "fulfilled"
      ? amount_of(pol_res.value, token_decimals)
      : null;
    const pol_fetchable = fetchable_res.status === "fulfilled"
      ? amount_of(fetchable_res.value, token_decimals)
      : null;
    const pol_fetched = fetched_res.status === "fulfilled"
      ? amount_of(fetched_res.value, token_decimals)
      : null;
    let pol_reason: string | null = null;
    let pol_error: string | undefined;
    for (const res of [pol_res, fetchable_res, fetched_res]) {
      if (res.status === "rejected") {
        pol_reason = error_reason(res.reason);
        pol_error = sanitize(error_message(res.reason), 256);
        break;
      }
    }

    return {
      vault: {
        address,
        asset: ethers.getAddress(String(asset_raw)),
        share_symbol: sanitize(share_symbol),
        share_decimals,
        total_assets: amount_of(BigInt(total_assets_raw), token_decimals),
        total_supply: amount_of(BigInt(total_supply_raw), share_decimals),
        util: amount_of(BigInt(util_raw), 18),
        fee,
        fee_reason,
        pol,
        pol_fetchable,
        pol_fetched,
        pol_reason,
        ...(fee_error === undefined ? {} : { fee_error }),
        ...(pol_error === undefined ? {} : { pol_error }),
      },
      reason: null,
    };
  } catch (e) {
    return {
      vault: null,
      reason: error_reason(e),
      error: sanitize(error_message(e), 256),
    };
  }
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
): Promise<ToolOutput> {
  const pools = args.pool
    ? [await resolve_pool(ctx, args.pool)]
    : await all_pools(ctx);
  const aggregate = args.pool === undefined;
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
  const count = rows.reduce((n, p) => n + p.tokens.length, 0);
  const text =
    `Vaults for ${count} token(s) across ${rows.length} pool(s) at block ${block_number}`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      block_number,
      pools: rows,
    },
  };
}
