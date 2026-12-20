import type { ethers } from "ethers";

import type { AcmaEvent } from "./acma-types.ts";
import { fetch_logs } from "./acma-events.ts";
import { scan_range } from "../scan/log-scan.ts";
import type { RunVersion } from "../../contract/version.ts";
import { DEFAULT_INDEX_CHUNK_BLOCKS } from "../engine/params.ts";

export type AcmaRangeScanOptions = {
  provider: ethers.Provider;
  run: RunVersion;
  acma_address: string;
  from_block: number;
  to_block: number;
  chunk_blocks?: number;
  on_chunk?: (events: AcmaEvent[], scanned_to: number) => void;
  /** Cumulative events from the scan start, matching fetch_logs onBatch. */
  on_batch?: (events: AcmaEvent[], scanned_to: number) => void;
  on_block?: (cursor: number, from: number, to: number) => void;
  on_shrink?: (next: number, error: unknown) => void;
  should_stop?: () => boolean;
};

/**
 * Scan ACMA logs over an inclusive block range with adaptive chunk sizing.
 */
export async function scan_acma_logs(
  options: AcmaRangeScanOptions,
): Promise<AcmaEvent[]> {
  const events: AcmaEvent[] = [];
  await scan_range<AcmaEvent>({
    from: options.from_block,
    to: options.to_block,
    chunk_blocks: options.chunk_blocks ?? DEFAULT_INDEX_CHUNK_BLOCKS,
    fetch: (from, to) => {
      options.on_block?.(from, options.from_block, options.to_block);
      return fetch_logs(
        options.provider,
        options.run,
        options.acma_address,
        from,
        to,
        to - from + 1,
      );
    },
    should_stop: options.should_stop,
    on_shrink: options.on_shrink,
    on_chunk: (chunk_events, scanned_to) => {
      events.push(...chunk_events);
      options.on_chunk?.(chunk_events, scanned_to);
      options.on_batch?.([...events], scanned_to);
    },
  });
  return events.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
}
