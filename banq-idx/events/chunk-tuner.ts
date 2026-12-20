const MIN_REQUEST_DEADLINE_MS = 5;
const DEFAULT_TARGET_REQUEST_MS = 2_000;
const DEFAULT_MAX_CHUNK_BLOCKS = 10_000;

export type ChunkTunerOptions = {
  initial_blocks?: number;
  max_blocks?: number;
  target_ms?: number;
};

/**
 * Learns a request-friendly `eth_getLogs` chunk size from observed latency.
 * It is a small scalar state object meant to be shared across scans/pages.
 */
export class ChunkTuner {
  #chunk: number;
  #ceiling: number;
  readonly #target_ms: number;
  #ms_per_block: number | null = null;
  #fast_streak = 0;

  constructor(options: ChunkTunerOptions = {}) {
    const initial = Math.max(
      1,
      Math.floor(options.initial_blocks ?? 2_000),
    );
    const max = options.max_blocks === undefined
      ? Math.max(initial, DEFAULT_MAX_CHUNK_BLOCKS)
      : Math.max(initial, Math.floor(options.max_blocks));
    this.#chunk = initial;
    this.#ceiling = max;
    this.#target_ms = Math.max(
      1,
      options.target_ms ?? DEFAULT_TARGET_REQUEST_MS,
    );
  }

  get current(): number {
    return this.#chunk;
  }

  get ms_per_block(): number | null {
    return this.#ms_per_block;
  }

  next_width(blocks_left: number, deadline_left_ms: number): number {
    if (blocks_left <= 0) return 0;
    if (Number.isFinite(deadline_left_ms) && deadline_left_ms <= 0) return 0;
    let width = Math.max(1, Math.min(this.#chunk, Math.floor(blocks_left)));
    if (Number.isFinite(deadline_left_ms)) {
      if (deadline_left_ms < MIN_REQUEST_DEADLINE_MS) return 0;
      if (this.#ms_per_block !== null && this.#ms_per_block > 0) {
        const budget_ms = Math.min(
          this.#target_ms,
          deadline_left_ms * 0.75,
        );
        const fit = Math.floor(budget_ms / this.#ms_per_block);
        width = fit >= 1 ? Math.min(width, fit) : 1;
      }
    }
    return Math.max(1, width);
  }

  record_success(
    blocks: number,
    elapsed_ms: number,
    width: number,
    full_width: boolean,
  ): void {
    const count = Math.max(1, blocks);
    const sample = Math.max(0, elapsed_ms) / count;
    this.#ms_per_block = this.#ms_per_block === null
      ? sample
      : this.#ms_per_block * 0.6 + sample * 0.4;
    if (elapsed_ms > this.#target_ms) {
      const next = Math.max(
        1,
        Math.min(
          this.#chunk,
          Math.floor(width * this.#target_ms / elapsed_ms),
        ),
      );
      this.#chunk = next;
      this.#fast_streak = 0;
      return;
    }
    if (full_width && elapsed_ms * 2 <= this.#target_ms) {
      this.#fast_streak++;
      if (this.#fast_streak >= 2) {
        this.#chunk = Math.min(
          this.#ceiling,
          Math.max(this.#chunk + 1, Math.floor(this.#chunk * 1.5)),
        );
        this.#fast_streak = 0;
      }
      return;
    }
    this.#fast_streak = 0;
  }

  record_timeout(width: number, timeout_ms: number): void {
    const count = Math.max(1, width);
    this.#chunk = Math.max(
      1,
      Math.floor(Math.min(this.#chunk, count) / 2),
    );
    this.#fast_streak = 0;
    if (Number.isFinite(timeout_ms) && timeout_ms > 0) {
      const sample = timeout_ms / count;
      this.#ms_per_block = this.#ms_per_block === null
        ? sample
        : Math.max(this.#ms_per_block, sample);
    }
  }

  record_range_shrink(next: number): void {
    const limit = Math.max(1, Math.floor(next));
    this.#chunk = Math.min(this.#chunk, limit);
    this.#ceiling = Math.min(this.#ceiling, limit);
    this.#fast_streak = 0;
  }
}
