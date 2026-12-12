// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";

Deno.test("mcp: get_pow_difficulty reports difficulty and block hash", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_pow_difficulty", {
      pool: "P000",
      mode: "supply",
      amount: "1",
    });
    assertEquals(data.mode, "supply");
    assertEquals(data.amount, "1");
    assertEquals(data.block_hash, `0x${"11".repeat(32)}`);
    assertEquals(data.tokens.length, 2);
    assertEquals(data.tokens[0].difficulty, "0");
  });
});

Deno.test("mcp: get_pow_difficulty requires a positive amount for supply/borrow", async () => {
  await with_client(async (client) => {
    for (
      const args of [
        { pool: "P000", mode: "supply" },
        { pool: "P000", mode: "borrow" },
        { pool: "P000", mode: "supply", amount: "0" },
      ]
    ) {
      const result = await client.callTool({
        name: "get_pow_difficulty",
        arguments: args,
      });
      assertEquals(result.isError, true);
      const structured = result.structuredContent as Record<string, any>;
      assertEquals(structured.reason, "invalid_argument");
      assert(String(structured.message).includes("amount"));
    }
  });
});

Deno.test("mcp: get_pow_difficulty liquidate ignores amount", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_pow_difficulty", {
      pool: "P000",
      mode: "liquidate",
      partial_exp: 2,
      amount: "0",
    });
    assertEquals(data.mode, "liquidate");
    assertEquals(data.partial_exp, 2);
    assertEquals(data.difficulty, "18");
  });
});
