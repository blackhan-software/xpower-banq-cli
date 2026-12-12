import { sleep } from "./sleep.ts";

export type RetryOptions = {
  maxRetry: number;
  delayMs: number;
  /** Predicate deciding whether an error may be retried; defaults to all errors. */
  retryable?: (error: unknown) => boolean;
};

export async function withRetry<T>(
  callable: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const { maxRetry: max, delayMs: delay_ms, retryable = () => true } = options;
  for (let attempt = 0; attempt <= max; attempt++) {
    try {
      return await callable(attempt);
    } catch (e) {
      if (!retryable(e)) {
        throw e;
      }
      if (attempt >= max) {
        throw e;
      }
      await sleep(delay_ms);
    }
  }
  throw new Error("unreachable");
}
