import { assertEquals } from "@std/assert";

import { McpError } from "../../banq-mcp/mcp-errors.ts";
import { tool_error } from "../prompts/errors.ts";
import { error_parts } from "./results.ts";

Deno.test("mcp results: error_parts preserves reason and display wording", () => {
  assertEquals(error_parts(new McpError("timeout", "read timed out")), {
    reason: "timeout",
    error: "read timed out",
  });
  assertEquals(
    error_parts(tool_error("invalid_argument", "unknown_pool", {
      pool: "p999",
      valid: "P000",
    })),
    {
      reason: "invalid_argument",
      error: "unknown pool: p999 (valid: P000)",
    },
  );
});

Deno.test("mcp results: error_parts sanitizes and bounds messages", () => {
  const result = error_parts(new Error(`bad\u0000${"x".repeat(300)}`));
  assertEquals(result.reason, "internal");
  assertEquals(result.error.startsWith("badxxx"), true);
  assertEquals(result.error.length, 256);
});
