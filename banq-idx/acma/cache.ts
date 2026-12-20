import type { ethers } from "ethers";

import { events_from_cache } from "./acma-cache.ts";
import { find_deploy_block, MAX_BLOCKS_DEFAULT } from "./acma-events.ts";
import type { AcmaCacheData, AcmaEvent } from "./acma-types.ts";
import type { RunVersion } from "../../contract/version.ts";
import { scan_acma_logs } from "./scan.ts";

export type AcmaCacheStore = {
  load(chain_id: number, acma: string): AcmaCacheData | null;
  save?: (
    chain_id: number,
    acma: string,
    from_block: number,
    to_block: number,
    events: AcmaEvent[],
  ) => void;
};

export type AcmaCachedScanOptions = {
  provider: ethers.Provider;
  chain_id: number;
  run: RunVersion;
  acma_address: string;
  to_block: number;
  max_blocks?: number;
  no_cache: boolean;
  from_block?: number;
  store?: AcmaCacheStore;
  on_block?: (cursor: number, from: number, to: number) => void;
  on_shrink?: (next: number, error: unknown) => void;
};

/**
 * Cache-aware ACMA event scan used by CLI commands.
 *
 * The cache is extended incrementally when it covers the requested start;
 * otherwise the requested range is rescanned from the deploy block (or the
 * explicit starting block).
 */
export async function scan_acma_cached(
  options: AcmaCachedScanOptions,
): Promise<AcmaEvent[]> {
  const chunk_blocks = options.max_blocks ?? MAX_BLOCKS_DEFAULT;
  const {
    provider,
    chain_id,
    run,
    acma_address,
    to_block,
    no_cache,
  } = options;

  if (no_cache) {
    const from = options.from_block ??
      await find_deploy_block(provider, acma_address);
    return await scan_acma_logs({
      provider,
      run,
      acma_address,
      from_block: from,
      to_block,
      chunk_blocks,
      on_block: options.on_block,
      on_shrink: options.on_shrink,
    });
  }

  const cache = options.store?.load(chain_id, acma_address) ?? null;
  if (cache) {
    const from = options.from_block ?? cache.fromBlock;
    if (from >= cache.fromBlock && to_block <= cache.toBlock) {
      return events_from_cache(cache).filter((e) =>
        e.block >= from && e.block <= to_block
      );
    }
    if (from >= cache.fromBlock) {
      const all_cached = events_from_cache(cache);
      const on_batch = (new_events: AcmaEvent[], scanned_to: number) => {
        if (new_events.length > 0) {
          options.store?.save?.(
            chain_id,
            acma_address,
            cache.fromBlock,
            scanned_to,
            [...all_cached, ...new_events],
          );
        }
      };
      const new_events = await scan_acma_logs({
        provider,
        run,
        acma_address,
        from_block: cache.toBlock + 1,
        to_block,
        chunk_blocks,
        on_batch,
        on_block: options.on_block,
        on_shrink: options.on_shrink,
      });
      all_cached.push(...new_events);
      if (new_events.length > 0) {
        options.store?.save?.(
          chain_id,
          acma_address,
          cache.fromBlock,
          to_block,
          all_cached,
        );
      }
      return all_cached.filter((e) => e.block >= from);
    }
  }

  const from = options.from_block ??
    await find_deploy_block(provider, acma_address);
  const on_batch = (events: AcmaEvent[], scanned_to: number) => {
    options.store?.save?.(chain_id, acma_address, from, scanned_to, events);
  };
  const events = await scan_acma_logs({
    provider,
    run,
    acma_address,
    from_block: from,
    to_block,
    chunk_blocks,
    on_batch,
    on_block: options.on_block,
    on_shrink: options.on_shrink,
  });
  options.store?.save?.(chain_id, acma_address, from, to_block, events);
  return events;
}
