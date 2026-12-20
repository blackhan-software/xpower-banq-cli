import { assertEquals, assertRejects } from "@std/assert";
import { map_limit } from "./map-limit.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

Deno.test("map_limit: preserves input order despite varying completion times", async () => {
  const result = await map_limit([30, 10, 20], 3, async (value) => {
    await sleep(value / 3);
    return value * 2;
  });
  assertEquals(result, [60, 20, 40]);
});

Deno.test("map_limit: bounds concurrency and passes the input index", async () => {
  let active = 0;
  let peak = 0;
  const result = await map_limit([0, 1, 2, 3, 4], 2, async (value, index) => {
    active++;
    peak = Math.max(peak, active);
    await sleep(5);
    active--;
    return { value, index };
  });
  assertEquals(peak, 2);
  assertEquals(result, [
    { value: 0, index: 0 },
    { value: 1, index: 1 },
    { value: 2, index: 2 },
    { value: 3, index: 3 },
    { value: 4, index: 4 },
  ]);
});

Deno.test("map_limit: handles empty input and clamps non-positive limits", async () => {
  assertEquals(await map_limit([], 4, (value) => Promise.resolve(value)), []);

  let active = 0;
  let peak = 0;
  const result = await map_limit([1, 2, 3], 0, async (value) => {
    active++;
    peak = Math.max(peak, active);
    await sleep(5);
    active--;
    return value;
  });
  assertEquals(result, [1, 2, 3]);
  assertEquals(peak, 1);
});

Deno.test("map_limit: propagates mapper rejection", async () => {
  await assertRejects(
    () =>
      map_limit([1, 2, 3], 2, (value) => {
        if (value === 2) return Promise.reject(new Error("failed"));
        return Promise.resolve(value);
      }),
    Error,
    "failed",
  );
});
