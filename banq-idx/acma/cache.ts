import type { ethers } from "ethers";

import { events_from_cache, validate_acma_cache_data } from "./acma-cache.ts";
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

function assert_block(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`invalid ${name}: ${value}`);
  }
}

function validate_options(options: AcmaCachedScanOptions): void {
  assert_block(options.to_block, "to-block");
  if (options.from_block !== undefined) {
    assert_block(options.from_block, "from-block");
    if (options.from_block > options.to_block) {
      throw new RangeError("from-block must not be after to-block");
    }
  }
  if (
    options.max_blocks !== undefined &&
    (!Number.isInteger(options.max_blocks) || options.max_blocks <= 0)
  ) {
    throw new RangeError(`invalid max-blocks: ${options.max_blocks}`);
  }
}

function event_key(event: AcmaEvent): string {
  return `${event.block}:${event.logIndex}:${event.txHash.toLowerCase()}`;
}

/** Deduplicate by (block, logIndex, txHash) and sort deterministically. */
function merge_events(...lists: AcmaEvent[][]): AcmaEvent[] {
  const unique = new Map<string, AcmaEvent>();
  for (const list of lists) {
    for (const event of list) {
      unique.set(event_key(event), event);
    }
  }
  return [...unique.values()].sort((a, b) =>
    a.block - b.block ||
    a.logIndex - b.logIndex ||
    a.txHash.toLowerCase().localeCompare(b.txHash.toLowerCase())
  );
}

function valid_cache(
  cache: AcmaCacheData | null,
  chain_id: number,
  acma_address: string,
): AcmaCacheData | null {
  if (cache === null) return null;
  const checked = validate_acma_cache_data(cache);
  if (checked === null) return null;
  if (checked.chainId !== chain_id) return null;
  if (checked.acma.toLowerCase() !== acma_address.toLowerCase()) return null;
  return checked;
}

/**
 * Cache-aware ACMA event scan used by CLI commands.
 *
 * The cached range and the requested range are merged by union: missing
 * prefix/suffix ranges are scanned, the persisted coverage never shrinks, and
 * completed scans are saved even when no new events were found.
 */
export async function scan_acma_cached(
  options: AcmaCachedScanOptions,
): Promise<AcmaEvent[]> {
  validate_options(options);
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
    if (from > to_block) return [];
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

  const loaded = options.store?.load(chain_id, acma_address) ?? null;
  const cache = valid_cache(loaded, chain_id, acma_address);
  if (cache) {
    const r_to = to_block;
    const r_from = options.from_block ?? cache.fromBlock;
    if (r_from >= cache.fromBlock && r_to <= cache.toBlock) {
      return merge_events(events_from_cache(cache)).filter((e) =>
        e.block >= r_from && e.block <= r_to
      );
    }

    let coverage_from = cache.fromBlock;
    const coverage_to = cache.toBlock;
    let merged = merge_events(events_from_cache(cache));

    if (r_from < cache.fromBlock) {
      // Scan the missing prefix without publishing partial coverage. The
      // existing cache remains untouched if this scan fails.
      const prefix_events = await scan_acma_logs({
        provider,
        run,
        acma_address,
        from_block: r_from,
        to_block: cache.fromBlock - 1,
        chunk_blocks,
        on_block: options.on_block,
        on_shrink: options.on_shrink,
      });
      merged = merge_events(merged, prefix_events);
      coverage_from = r_from;
      options.store?.save?.(
        chain_id,
        acma_address,
        coverage_from,
        coverage_to,
        merged,
      );
    }

    if (r_to > coverage_to) {
      const base = merged;
      const suffix_from = coverage_to + 1;
      let saved_to = coverage_to;
      let saved_new_count = 0;
      let saved_at = Date.now();
      const save = (new_events: AcmaEvent[], scanned_to: number) => {
        options.store?.save?.(
          chain_id,
          acma_address,
          coverage_from,
          scanned_to,
          merge_events(base, new_events),
        );
        saved_to = scanned_to;
        saved_new_count = new_events.length;
        saved_at = Date.now();
      };
      const on_batch = (new_events: AcmaEvent[], scanned_to: number) => {
        const now = Date.now();
        const due = new_events.length > saved_new_count ||
          scanned_to - saved_to >= CHECKPOINT_BLOCKS ||
          now - saved_at >= CHECKPOINT_MS;
        if (!due) return;
        save(new_events, scanned_to);
      };
      const suffix_events = await scan_acma_logs({
        provider,
        run,
        acma_address,
        from_block: suffix_from,
        to_block: r_to,
        chunk_blocks,
        on_batch,
        on_block: options.on_block,
        on_shrink: options.on_shrink,
      });
      if (saved_to !== r_to || saved_new_count !== suffix_events.length) {
        save(suffix_events, r_to);
      }
      merged = merge_events(base, suffix_events);
    }

    return merged.filter((e) => e.block >= r_from && e.block <= r_to);
  }

  const from = options.from_block ??
    await find_deploy_block(provider, acma_address);
  if (from > to_block) return [];
  let saved_to = from - 1;
  let saved_count = 0;
  let saved_at = Date.now();
  const save = (events: AcmaEvent[], scanned_to: number) => {
    const merged = merge_events(events);
    options.store?.save?.(
      chain_id,
      acma_address,
      from,
      scanned_to,
      merged,
    );
    saved_to = scanned_to;
    saved_at = Date.now();
    saved_count = events.length;
  };
  const on_batch = (events: AcmaEvent[], scanned_to: number) => {
    const now = Date.now();
    const due = events.length > saved_count ||
      scanned_to - saved_to >= CHECKPOINT_BLOCKS ||
      now - saved_at >= CHECKPOINT_MS;
    if (!due) return;
    save(events, scanned_to);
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
  return merge_events(events);
}
