/**
 * Run an async mapper with bounded concurrency, preserving input order.
 *
 * @param items - inputs to map
 * @param limit - maximum concurrent workers; values below 1 are clamped to 1
 * @param fn - async mapper receiving the item and its input index
 */
export async function map_limit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), items.length) },
    async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        out[index] = await fn(items[index], index);
      }
    },
  );
  await Promise.all(workers);
  return out;
}
