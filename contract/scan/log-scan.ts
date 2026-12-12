/** RPC errors reporting an oversized `eth_getLogs` block range. */
export const RANGE_LIMIT_RE =
  /block range.*(?:too large|maximum|exceed)|exceeds? the maximum of \d+ blocks|maximum of \d+ blocks/i;

function message_of(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Derive a smaller chunk size after an RPC range-limit error.
 *
 * Prefers an explicit "maximum of N blocks" limit when present, otherwise
 * halves the current size. Returns `null` when the error is unrelated or the
 * chunk cannot shrink further.
 */
export function shrink_chunk(current: number, error: unknown): number | null {
  if (current <= 1) return null;
  const message = message_of(error);
  if (!RANGE_LIMIT_RE.test(message)) return null;
  const limit = /maximum of (\d+) blocks/i.exec(message);
  const parsed = limit === null ? NaN : Number(limit[1]);
  const candidate = Number.isFinite(parsed) && parsed > 0
    ? Math.min(current, Math.floor(parsed))
    : Math.floor(current / 2);
  const next = candidate < current
    ? Math.max(1, candidate)
    : Math.max(1, Math.floor(current / 2));
  return next < current ? next : null;
}

export type ScanRangeOptions<T> = {
  from: number;
  to: number;
  chunk_blocks: number;
  /** Fetch one inclusive log-range chunk and decode it. */
  fetch: (from: number, to: number) => Promise<T[]>;
  /** Called for every successfully fetched chunk. */
  on_chunk: (items: T[], scanned_to: number) => void;
  /** Stop before starting the next fetch/chunk. */
  should_stop?: () => boolean;
  /** Called when the RPC requires a smaller chunk; persists the new size. */
  on_shrink?: (next: number, error: unknown) => void;
};

/**
 * Walk an inclusive block range in chunks, shrinking on RPC range-limit errors.
 */
export async function scan_range<T>(opts: ScanRangeOptions<T>): Promise<void> {
  let chunk = opts.chunk_blocks;
  let cursor = opts.from;
  while (cursor <= opts.to) {
    if (opts.should_stop?.()) return;
    let end = Math.min(cursor + chunk - 1, opts.to);
    let items: T[] | null = null;
    while (items === null) {
      try {
        items = await opts.fetch(cursor, end);
      } catch (e) {
        if (opts.should_stop?.()) return;
        const next = shrink_chunk(chunk, e);
        if (next === null) throw e;
        opts.on_shrink?.(next, e);
        chunk = next;
        end = Math.min(cursor + chunk - 1, opts.to);
      }
    }
    if (opts.should_stop?.()) return;
    opts.on_chunk(items, end);
    cursor = end + 1;
  }
}
