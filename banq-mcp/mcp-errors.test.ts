import { assertEquals } from "@std/assert";
import { makeError } from "ethers";
import { ArgumentError } from "../arg/types.ts";
import { error_message, error_reason, McpError } from "./mcp-errors.ts";

Deno.test("mcp errors: maps stable reasons", () => {
  assertEquals(error_reason(new McpError("not_found", "nope")), "not_found");
  assertEquals(error_reason(new ArgumentError("bad")), "invalid_argument");
  assertEquals(error_reason(new Error("tool call timed out")), "timeout");
  assertEquals(error_reason(new Error("fetch failed")), "rpc_unavailable");
  assertEquals(error_reason(new Error("boom")), "internal");
  const call_error = makeError("revert", "CALL_EXCEPTION", {
    action: "call",
    data: "0x",
    reason: "insufficient balance",
    transaction: {
      to: "0x0000000000000000000000000000000000000000",
      data: "0x",
    },
    invocation: null,
    revert: null,
  });
  assertEquals(error_reason(call_error), "revert");
});

Deno.test("mcp errors: clips long messages and preserves short ones", () => {
  const short = new McpError("x", "short message");
  assertEquals(error_message(short), "short message");
  const long = new McpError("x", "a".repeat(700));
  const clipped = error_message(long);
  assertEquals(clipped.length, 512);
  assertEquals(clipped.endsWith("…"), true);
  assertEquals(error_message("plain"), "plain");
});
