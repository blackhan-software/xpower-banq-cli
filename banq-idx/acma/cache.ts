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

/** Persist event-free scan progress at most this far apart. */
const CHECKPOINT_BLOCKS = 100_000;
/** Persist event-free scan progress at most this often (milliseconds). */
const CHECKPOINT_MS = 30_000;

/**
 * Cache-aware ACMA event scan used by CLI commands.
 *
 * The cache is extended incrementally when it covers the requested start;
 * otherwise the requested range is rescanned from the deploy block (or the
 * explicit starting block). Completed ranges are persisted even when no new
 * events were found, so a later scan does not repeat already-checked blocks.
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
      let saved_to = cache.toBlock;
      let saved_new_count = 0;
      let saved_at = Date.now();
      const save = (events: AcmaEvent[], scanned_to: number) => {
        options.store?.save?.(
          chain_id,
          acma_address,
          cache.fromBlock,
          scanned_to,
          events,
        );
        saved_to = scanned_to;
        saved_at = Date.now();
      };
      const on_batch = (new_events: AcmaEvent[], scanned_to: number) => {
        const now = Date.now();
        const due = new_events.length > saved_new_count ||
          scanned_to - saved_to >= CHECKPOINT_BLOCKS ||
          now - saved_at >= CHECKPOINT_MS;
        if (!due) return;
        save([...all_cached, ...new_events], scanned_to);
        saved_new_count = new_events.length;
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
      if (saved_to !== to_block || saved_new_count !== new_events.length) {
        save(all_cached, to_block);
      }
      return all_cached.filter((e) => e.block >= from);
    }
  }

  const from = options.from_block ??
    await find_deploy_block(provider, acma_address);
  let saved_to = from - 1;
  let saved_count = 0;
  let saved_at = Date.now();
  const save = (events: AcmaEvent[], scanned_to: number) => {
    options.store?.save?.(chain_id, acma_address, from, scanned_to, events);
    saved_to = scanned_to;
    saved_at = Date.now();
  };
  const on_batch = (events: AcmaEvent[], scanned_to: number) => {
    const now = Date.now();
    const due = events.length > saved_count ||
      scanned_to - saved_to >= CHECKPOINT_BLOCKS ||
      now - saved_at >= CHECKPOINT_MS;
    if (!due) return;
    save(events, scanned_to);
    saved_count = events.length;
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
  if (saved_to !== to_block || saved_count !== events.length) {
    save(events, to_block);
  }
  return events;
}
