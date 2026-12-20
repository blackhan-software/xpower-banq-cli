/** Default number of blocks scanned per `eth_getLogs` request. */
export const DEFAULT_INDEX_CHUNK_BLOCKS = 2_000;
/** Re-fetch a small overlap to absorb shallow reorgs. */
export const DEFAULT_REORG_OVERLAP = 12;

/** First block of the reorg overlap window ending at `indexed_to`. */
export function overlap_from(
  indexed_to: number,
  floor: number,
  overlap: number = DEFAULT_REORG_OVERLAP,
): number {
  return Math.max(floor, indexed_to - overlap + 1);
}
