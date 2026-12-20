import { Decimal } from "decimal.js";
import { ethers } from "ethers";

import { read_wrapper_ref } from "../contract/read/wrapper.ts";

import { error_reason } from "../banq-mcp/mcp-errors.ts";
import { amount_of, hex } from "./tool/amounts.ts";
import {
  LOCK_BONUS_ID,
  LOCK_MALUS_ID,
  param_of,
  pool_contract,
  position_contract,
} from "./tool/contracts.ts";
import { resolve_pool } from "./tool/pool.ts";
import { decimals_of, symbol_of } from "./tool/token.ts";
import { define_tool } from "./tool/define.ts";
import { render_get_pool_config } from "./prompts/summary.ts";
import type { Amount, McpContext } from "./types.ts";

type ModelInfo = {
  base: string;
  rate: string;
  spread: string;
  util: string;
};

type WeightInfo = {
  supply: number;
  borrow: number;
  ltv: string | null;
};

type LockParams = { bonus: Amount; malus: Amount };

type WrapperConfigResult = {
  wrapper: { address: string; delta_s: number } | null;
  reason: string | null;
};

type WeightsResult = {
  weights: WeightInfo | null;
  reason: string | null;
};

type LockParamsResult = {
  lock_params: LockParams | null;
  reason: string | null;
};

type ModelsResult = {
  supply: ModelInfo | null;
  borrow: ModelInfo | null;
  reason: string | null;
};

async function model_of(
  contract: ethers.Contract,
): Promise<{ model: ModelInfo | null; reason: string | null }> {
  try {
    const m = await contract.model() as ethers.Result;
    return {
      model: {
        base: BigInt(m.base ?? m[0] ?? 0n).toString(),
        rate: BigInt(m.rate ?? m[1] ?? 0n).toString(),
        spread: BigInt(m.spread ?? m[2] ?? 0n).toString(),
        util: BigInt(m.util ?? m[3] ?? 0n).toString(),
      },
      reason: null,
    };
  } catch (e) {
    return { model: null, reason: error_reason(e) };
  }
}

async function read_wrapper_config(
  pool: ethers.Contract,
  token: bigint,
): Promise<WrapperConfigResult> {
  try {
    const result = await read_wrapper_ref(pool, token);
    if (result.ok) {
      return {
        wrapper: {
          address: result.ref.address,
          delta_s: result.ref.delta_s,
        },
        reason: null,
      };
    }
    const reason = result.reason === "wrapper_unavailable" &&
        result.cause !== undefined
      ? error_reason(result.cause)
      : result.reason;
    return { wrapper: null, reason };
  } catch (e) {
    return { wrapper: null, reason: error_reason(e) };
  }
}

async function read_weights(
  pool: ethers.Contract,
  token: bigint,
): Promise<WeightsResult> {
  try {
    const w = await pool.weightOf(hex(token)) as ethers.Result;
    const borrow = Number(w.borrow ?? w[0] ?? 0n);
    const supply = Number(w.supply ?? w[1] ?? 0n);
    return {
      weights: {
        supply,
        borrow,
        ltv: borrow > 0 ? new Decimal(supply).div(borrow).toFixed(6) : null,
      },
      reason: null,
    };
  } catch (e) {
    return { weights: null, reason: error_reason(e) };
  }
}

async function read_lock_params(
  ctx: McpContext,
  S: ethers.Contract,
  B: ethers.Contract,
): Promise<LockParamsResult> {
  const [bonus_res, malus_res] = await Promise.allSettled([
    param_of(ctx, S, LOCK_BONUS_ID),
    param_of(ctx, B, LOCK_MALUS_ID),
  ]);
  if (
    bonus_res.status === "fulfilled" && malus_res.status === "fulfilled"
  ) {
    return {
      lock_params: {
        bonus: amount_of(bonus_res.value, 18),
        malus: amount_of(malus_res.value, 18),
      },
      reason: null,
    };
  }
  if (bonus_res.status === "rejected") {
    return { lock_params: null, reason: error_reason(bonus_res.reason) };
  }
  if (malus_res.status === "rejected") {
    return { lock_params: null, reason: error_reason(malus_res.reason) };
  }
  return { lock_params: null, reason: null };
}

async function read_models(
  S: ethers.Contract,
  B: ethers.Contract,
): Promise<ModelsResult> {
  const [supply_model_res, borrow_model_res] = await Promise.allSettled([
    model_of(S),
    model_of(B),
  ]);
  const supply_model = supply_model_res.status === "fulfilled"
    ? supply_model_res.value
    : {
      model: null,
      reason: error_reason(supply_model_res.reason),
    };
  const borrow_model = borrow_model_res.status === "fulfilled"
    ? borrow_model_res.value
    : {
      model: null,
      reason: error_reason(borrow_model_res.reason),
    };
  return {
    supply: supply_model.model,
    borrow: borrow_model.model,
    reason: supply_model.reason ?? borrow_model.reason,
  };
}

async function token_config(
  ctx: McpContext,
  POOL: ethers.Contract,
  token: bigint,
) {
  const [symbol, decimals, supply_addr, borrow_addr, vault_addr] = await Promise
    .all([
      symbol_of(ctx, token),
      decimals_of(ctx, token),
      POOL.supplyOf(hex(token)) as Promise<string>,
      POOL.borrowOf(hex(token)) as Promise<string>,
      POOL.vaultOf(hex(token)) as Promise<string>,
    ]);
  const S = position_contract(ctx, supply_addr);
  const B = position_contract(ctx, borrow_addr);

  const [wrapper_result, weights_result, lock_result, models_result] =
    await Promise.all([
      read_wrapper_config(POOL, token),
      read_weights(POOL, token),
      read_lock_params(ctx, S, B),
      read_models(S, B),
    ]);

  return {
    symbol,
    address: hex(token),
    decimals,
    contracts: {
      supply_position: ethers.getAddress(supply_addr),
      borrow_position: ethers.getAddress(borrow_addr),
      vault: ethers.getAddress(vault_addr),
      wrapper: wrapper_result.wrapper,
    },
    wrapper_reason: wrapper_result.reason,
    weights: weights_result.weights,
    weights_reason: weights_result.reason,
    lock_params: lock_result.lock_params,
    lock_params_reason: lock_result.reason,
    models: {
      supply: models_result.supply,
      borrow: models_result.borrow,
    },
    models_reason: models_result.reason,
  };
}

/**
 * `get_pool_config` — static and governance-set config for one pool.
 */
export async function get_pool_config(
  ctx: McpContext,
  args: { pool: string },
) {
  const pool = await resolve_pool(ctx, args.pool);
  const reg = await ctx.registry();
  const POOL = pool_contract(ctx, pool.address);
  const block_number = await ctx.provider.getBlockNumber();
  const [token_addrs, oracle] = await Promise.all([
    POOL.tokens() as Promise<string[]>,
    POOL.oracle() as Promise<string>,
  ]);
  const oracle_name = reg.byAddress.get(BigInt(oracle)) ?? oracle;

  const rows = await ctx.call(async () => {
    const tokens: bigint[] = token_addrs.map((t) => BigInt(t));
    return await Promise.all(
      tokens.map((token) => token_config(ctx, POOL, token)),
    );
  });

  const structured = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    block_number,
    pool: { name: pool.name, address: hex(pool.address) },
    oracle: { name: oracle_name, address: ethers.getAddress(oracle) },
    tokens: rows,
  };
  return structured;
}

export const get_pool_config_tool = define_tool({
  run: get_pool_config,
  render: render_get_pool_config,
});
