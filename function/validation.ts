/** Shared input-format predicates/patterns used by CLI, MCP and config layers. */

export const ADDRESS_RX = /^0x[0-9a-fA-F]{40}$/;
export const ZERO_ADDRESS_RX = /^0x0{40}$/i;
export const POOL_NAME_RX = /^[Pp]\d{3}$/;
export const ORACLE_NAME_RX = /^[Tt]\d{3}$/;
export const HD_PATH_RX = /^m(\/\d+'?)+$/;

export function is_evm_address(value: string): boolean {
  return ADDRESS_RX.test(value);
}

export function is_zero_address(value: string): boolean {
  return ZERO_ADDRESS_RX.test(value);
}

export function is_pool_name(value: string): boolean {
  return POOL_NAME_RX.test(value);
}

export function is_oracle_name(value: string): boolean {
  return ORACLE_NAME_RX.test(value);
}
