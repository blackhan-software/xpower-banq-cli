import "../function/as-bigint.ts";
import { as_bigint } from "../function/as-bigint.ts";
import { cache_by } from "./cache-by.ts";
import { type EnvSource, process_env } from "./env-source.ts";

/**
 * @returns address associated with given env-prefix
 */
export function address_by(
  env_prefix: string,
  env_suffix: string,
  env: EnvSource = process_env,
): bigint | undefined {
  const value = env.get(`${env_prefix}_ADDRESS_${env_suffix}`);
  if (value !== undefined) return as_bigint(value);
}
/**
 * @returns prefix associated with given env-address (or discovered name)
 */
export function prefix_by(
  env_address: bigint,
  env: EnvSource = process_env,
): string | undefined {
  const key = key_by(env_address, env);
  if (key !== undefined) {
    return key.split("_")[0];
  }
}
/**
 * @returns the environment key associated with given env-address
 */
function key_by(
  env_address: bigint,
  env: EnvSource,
): string | undefined {
  return cache_by(ADDRESS_RX, env).get(env_address);
}
const ADDRESS_RX = /_ADDRESS$|_ADDRESS_(v[0-9]+[a-z])$/;
