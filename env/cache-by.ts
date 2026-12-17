import { as_bigint } from "../function/as-bigint.ts";
import { registry_reverse } from "./registry-reverse.ts";
import { type EnvSource, process_env } from "./env-source.ts";

const CACHE: Map<EnvSource, [string, bigint][]> = new Map();
/**
 * @returns a map of env-address to env-key for matching regex, merged with
 * the active discovery-registry reverse map (address -> name).
 */
export function cache_by(
  regex: RegExp,
  env: EnvSource = process_env,
): ReadonlyMap<bigint, string> {
  let entries = CACHE.get(env);
  if (entries === undefined) {
    entries = [];
    for (const [key, value] of Object.entries(env.entries())) {
      const addr = as_bigint(value);
      if (addr !== undefined) {
        entries.push([key, addr]);
      }
    }
    CACHE.set(env, entries);
  }
  const cached = new Map<bigint, string>();
  for (const [key, addr] of entries) {
    if (key.match(regex)) cached.set(addr, key);
  }
  const merged = new Map(cached);
  for (const [addr, name] of registry_reverse()) {
    merged.set(addr, name);
  }
  return merged;
}
/**
 * Clears the env-address cache, allowing re-population on next access.
 */
export function cache_clear(): void {
  CACHE.clear();
}
/**
 * @returns manager to retrieve and clear the env-address cache
 */
export default { by: cache_by, clear: cache_clear };
