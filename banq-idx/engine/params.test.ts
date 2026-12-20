import { assertEquals } from "@std/assert";

import { DEFAULT_REORG_OVERLAP, overlap_from } from "./params.ts";

Deno.test("params: overlap_from clamps to floor", () => {
  assertEquals(overlap_from(100, 0), 100 - DEFAULT_REORG_OVERLAP + 1);
  assertEquals(overlap_from(5, 10), 10);
});
