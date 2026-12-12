import type { ethers } from "ethers";

import {
  feed_contract as shared_feed_contract,
  LOCK_BONUS_ID,
  LOCK_MALUS_ID,
  param_of as shared_param_of,
  pool_contract as shared_pool_contract,
  position_contract as shared_position_contract,
  token_contract as shared_token_contract,
  U112_MAX,
  vault_contract as shared_vault_contract,
  WAD,
  wrapper_contract as shared_wrapper_contract,
} from "../../contract/read/contracts.ts";
import type { McpContext } from "../types.ts";

export { LOCK_BONUS_ID, LOCK_MALUS_ID, U112_MAX, WAD };

/**
 * @returns a Pool contract bound to the read-only provider
 */
export function pool_contract(ctx: McpContext, address: bigint) {
  return shared_pool_contract(ctx.provider, ctx.run, address);
}

/**
 * @returns a Position contract bound to the read-only provider
 */
export function position_contract(ctx: McpContext, address: string) {
  return shared_position_contract(ctx.provider, ctx.run, address);
}

/**
 * @returns a Vault contract bound to the read-only provider
 */
export function vault_contract(ctx: McpContext, address: string) {
  return shared_vault_contract(ctx.provider, ctx.run, address);
}

/**
 * @returns an ERC-4626 wrapper contract bound to the read-only provider
 */
export function wrapper_contract(ctx: McpContext, address: string) {
  return shared_wrapper_contract(ctx.provider, address);
}

/**
 * @returns a feed contract bound to the read-only provider
 */
export function feed_contract(ctx: McpContext, address: string) {
  return shared_feed_contract(ctx.provider, address);
}

/**
 * Resolve a governance parameter across runs: v11a (`parameterOf`) and
 * v11b/v11c (`paramOf`).
 */
export function param_of(
  ctx: McpContext,
  contract: ethers.Contract,
  id: bigint,
): Promise<bigint> {
  return shared_param_of(contract, ctx.run, id);
}

/**
 * @returns an ERC20 contract bound to the read-only provider
 */
export function token_contract(ctx: McpContext, address: string) {
  return shared_token_contract(ctx.provider, address);
}
