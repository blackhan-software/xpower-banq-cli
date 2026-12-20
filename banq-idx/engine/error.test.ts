import { assertEquals } from "@std/assert";

import { describe_index_error, IndexError, MAX_ERROR_CHARS } from "./error.ts";

Deno.test("index error: carries stable reason and description", () => {
  const error = new IndexError("timeout", "warm-up exceeded");
  assertEquals(error.name, "IndexError");
  assertEquals(describe_index_error(error), {
    reason: "timeout",
    message: "warm-up exceeded",
  });
});

Deno.test("index error: classifies provider failures like MCP errors", () => {
  assertEquals(
    describe_index_error(new Error("service unavailable")).reason,
    "rpc_unavailable",
  );
  assertEquals(describe_index_error(new Error("timed out")).reason, "timeout");
  assertEquals(describe_index_error(new Error("boom")).reason, "internal");
});

Deno.test("index error: clips long messages", () => {
  const described = describe_index_error(new Error("a".repeat(700)));
  assertEquals(described.message.length, MAX_ERROR_CHARS);
  assertEquals(described.message.endsWith("…"), true);
});
