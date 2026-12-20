/**
 * Race `promise` against a timer, cleaning up the timer in either outcome.
 *
 * Callers own the timeout error shape via `make_error`, so MCP, scan and CLI
 * paths can keep their existing error types and messages.
 */
export function with_timeout<T>(
  promise: Promise<T>,
  ms: number,
  make_error: () => unknown = () => new Error("timeout"),
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(make_error()), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
