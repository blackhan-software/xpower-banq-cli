import type { Registry } from "../env/registry.ts";

export function empty_registry(): Registry {
  return {
    tokens: new Map(),
    byAddress: new Map(),
    oracles: new Map(),
    acma: 0n,
    pools: new Map(),
    caps: 0n,
  };
}
