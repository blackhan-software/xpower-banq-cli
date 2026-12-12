import { assertEquals, assertRejects } from "@std/assert";
import { scan_range, shrink_chunk } from "./log-scan.ts";

Deno.test("log-scan: shrink_chunk honors maximum and halves", () => {
  assertEquals(
    shrink_chunk(2000, new Error("exceeds maximum of 20 blocks")),
    20,
  );
  assertEquals(shrink_chunk(2000, new Error("block range too large")), 1000);
  assertEquals(shrink_chunk(1, new Error("block range too large")), null);
  assertEquals(shrink_chunk(100, new Error("other")), null);
});

Deno.test("log-scan: scan_range shrinks and reports chunks", async () => {
  const seen: [number, number][] = [];
  const chunks: [number[], number][] = [];
  await scan_range<number>({
    from: 0,
    to: 99,
    chunk_blocks: 50,
    fetch: (from, to) => {
      seen.push([from, to]);
      if (to - from + 1 > 25) {
        return Promise.reject(new Error("exceeds maximum of 25 blocks"));
      }
      return Promise.resolve([from, to]);
    },
    on_shrink: (next) => assertEquals(next, 25),
    on_chunk: (items, end) => chunks.push([items, end]),
  });
  assertEquals(chunks.map((c) => c[1]), [24, 49, 74, 99]);
  assertEquals(seen.at(-1), [75, 99]);
});

Deno.test("log-scan: scan_range stops and rethrows unrelated errors", async () => {
  let calls = 0;
  await scan_range<number>({
    from: 0,
    to: 10,
    chunk_blocks: 5,
    fetch: () => {
      calls++;
      return Promise.resolve([1]);
    },
    should_stop: () => calls >= 1,
    on_chunk: () => {},
  });
  assertEquals(calls, 1);

  await assertRejects(() =>
    scan_range<number>({
      from: 0,
      to: 10,
      chunk_blocks: 5,
      fetch: () => Promise.reject(new Error("boom")),
      on_chunk: () => {},
    })
  );
});
