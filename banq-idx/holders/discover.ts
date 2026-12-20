import { ethers } from "ethers";

import type { RunVersion } from "../../contract/version.ts";
import type { Registry } from "../../env/registry.ts";
import { addressOf as x } from "../../function/address.ts";
import { is_zero_address } from "../../function/validation.ts";
import { pool_contract } from "../../contract/read/contracts.ts";
import { read_wrapper_ref } from "../../contract/read/wrapper.ts";

export type HolderTargetSource = {
  provider: ethers.AbstractProvider;
  run: RunVersion;
  registry: () => Promise<Registry>;
};

function add_target(
  targets: Set<string>,
  raw: unknown,
): void {
  if (typeof raw !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(raw)) return;
  try {
    const address = ethers.getAddress(raw);
    if (!is_zero_address(address)) targets.add(address);
  } catch {
    // Ignore malformed addresses discovered from faulty RPC replies.
  }
}

/**
 * Enumerate all supply/borrow position and wrapper contracts for configured
 * pools; used for background prewarm.
 */
export async function discover_holder_targets(
  source: HolderTargetSource,
): Promise<string[]> {
  const reg = await source.registry();
  const targets = new Set<string>();
  const pools = [...reg.pools.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [, pool_address] of pools) {
    const POOL = pool_contract(source.provider, source.run, pool_address);
    let token_addresses: string[];
    try {
      token_addresses = await POOL.tokens() as string[];
    } catch {
      continue;
    }
    for (const raw_token of token_addresses) {
      let token: bigint;
      try {
        token = BigInt(raw_token);
      } catch {
        continue;
      }
      const token_address = x(token);
      const results = await Promise.allSettled([
        POOL.supplyOf(token_address) as Promise<string>,
        POOL.borrowOf(token_address) as Promise<string>,
        read_wrapper_ref(POOL, token),
      ]);
      if (results[0].status === "fulfilled") {
        add_target(targets, results[0].value);
      }
      if (results[1].status === "fulfilled") {
        add_target(targets, results[1].value);
      }
      if (results[2].status === "fulfilled" && results[2].value.ok) {
        add_target(targets, results[2].value.ref.address);
      }
    }
  }
  return [...targets];
}
