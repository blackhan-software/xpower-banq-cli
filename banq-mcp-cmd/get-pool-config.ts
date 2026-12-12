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
import type { Amount, McpContext, ToolOutput } from "./types.ts";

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

/**
 * `get_pool_config` — static and governance-set config for one pool.
 */
export async function get_pool_config(
  ctx: McpContext,
  args: { pool: string },
): Promise<ToolOutput> {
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
      tokens.map(async (token) => {
        const [symbol, decimals, supply_addr, borrow_addr, vault_addr] =
          await Promise.all([
            symbol_of(ctx, token),
            decimals_of(ctx, token),
            POOL.supplyOf(hex(token)) as Promise<string>,
            POOL.borrowOf(hex(token)) as Promise<string>,
            POOL.vaultOf(hex(token)) as Promise<string>,
          ]);
        const S = position_contract(ctx, supply_addr);
        const B = position_contract(ctx, borrow_addr);

        const [
          wrapper_res,
          weight_res,
          bonus_res,
          malus_res,
          supply_model_res,
          borrow_model_res,
        ] = await Promise.allSettled([
          read_wrapper_ref(POOL, token),
          POOL.weightOf(hex(token)) as Promise<ethers.Result>,
          param_of(ctx, S, LOCK_BONUS_ID),
          param_of(ctx, B, LOCK_MALUS_ID),
          model_of(S),
          model_of(B),
        ]);

        let wrapper: { address: string; delta_s: number } | null = null;
        let wrapper_reason: string | null = null;
        if (wrapper_res.status === "fulfilled") {
          if (wrapper_res.value.ok) {
            wrapper = {
              address: wrapper_res.value.ref.address,
              delta_s: wrapper_res.value.ref.delta_s,
            };
          } else {
            wrapper_reason =
              wrapper_res.value.reason === "wrapper_unavailable" &&
                wrapper_res.value.cause !== undefined
                ? error_reason(wrapper_res.value.cause)
                : wrapper_res.value.reason;
          }
        } else {
          wrapper_reason = error_reason(wrapper_res.reason);
        }

        let weights: WeightInfo | null = null;
        let weights_reason: string | null = null;
        if (weight_res.status === "fulfilled") {
          try {
            const w = weight_res.value;
            const borrow = Number(w.borrow ?? w[0] ?? 0n);
            const supply = Number(w.supply ?? w[1] ?? 0n);
            weights = {
              supply,
              borrow,
              ltv: borrow > 0
                ? new Decimal(supply).div(borrow).toFixed(6)
                : null,
            };
          } catch (e) {
            weights_reason = error_reason(e);
          }
        } else {
          weights_reason = error_reason(weight_res.reason);
        }

        let lock_params: LockParams | null = null;
        let lock_params_reason: string | null = null;
        if (
          bonus_res.status === "fulfilled" && malus_res.status === "fulfilled"
        ) {
          lock_params = {
            bonus: amount_of(bonus_res.value, 18),
            malus: amount_of(malus_res.value, 18),
          };
        } else if (bonus_res.status === "rejected") {
          lock_params_reason = error_reason(bonus_res.reason);
        } else if (malus_res.status === "rejected") {
          lock_params_reason = error_reason(malus_res.reason);
        }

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
        const models_reason = supply_model.reason ?? borrow_model.reason;

        return {
          symbol,
          address: hex(token),
          decimals,
          contracts: {
            supply_position: ethers.getAddress(supply_addr),
            borrow_position: ethers.getAddress(borrow_addr),
            vault: ethers.getAddress(vault_addr),
            wrapper,
          },
          wrapper_reason,
          weights,
          weights_reason,
          lock_params,
          lock_params_reason,
          models: {
            supply: supply_model.model,
            borrow: borrow_model.model,
          },
          models_reason,
        };
      }),
    );
  });

  const text =
    `Pool ${pool.name}: config for ${rows.length} token(s), oracle ${oracle_name}, block ${block_number}`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      block_number,
      pool: { name: pool.name, address: hex(pool.address) },
      oracle: { name: oracle_name, address: ethers.getAddress(oracle) },
      tokens: rows,
    },
  };
}
