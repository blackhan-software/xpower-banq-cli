import type { ethers } from "ethers";

import { HolderIndex } from "../../banq-idx/holders/holders-index.ts";
import type { HolderIndexSnapshot } from "../../banq-idx/holders/model.ts";
import { sleep } from "../../function/sleep.ts";

export const DEFAULT_HOLDER_INDEX_TIMEOUT_MS = 120_000;
export const DEFAULT_HOLDER_INDEX_POLL_MS = 25;

export type RunHolderIndexOptions = {
  provider: ethers.Provider;
  chain_id: number;
  address: string;
  timeout_ms?: number;
  poll_ms?: number;
  logger?: (message: string) => void;
};

/**
 * Run one holder-index target to a terminal snapshot for a CLI read command.
 */
export async function run_holder_index(
  options: RunHolderIndexOptions,
): Promise<HolderIndexSnapshot> {
  const index = new HolderIndex({
    provider: options.provider,
    chain_id: options.chain_id,
    logger: options.logger,
  });
  try {
    let snapshot = index.request(options.address);
    const deadline = Date.now() +
      (options.timeout_ms ?? DEFAULT_HOLDER_INDEX_TIMEOUT_MS);
    while (snapshot.status === "indexing" || snapshot.status === "idle") {
      if (Date.now() >= deadline) {
        throw new Error(
          `holder index timed out for ${options.address}; retry the request`,
        );
      }
      await sleep(options.poll_ms ?? DEFAULT_HOLDER_INDEX_POLL_MS);
      snapshot = index.snapshot(options.address);
    }
    if (snapshot.status === "error") {
      throw new Error(
        snapshot.last_error?.message ?? "holder index failed",
      );
    }
    return snapshot;
  } finally {
    index.stop();
  }
}
