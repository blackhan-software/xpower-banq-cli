// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";

Deno.test("mcp: get_pool includes caps, usage and rates", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_pool", { pool: "P000" });
    const token = data.tokens[0];
    assertEquals(token.symbol, "APOW");
    assertEquals(token.decimals, 18);
    assertEquals(token.cap_supply.value, "1000000.0");
    assertEquals(token.used_supply.value, "1000.0");
    assertEquals(token.used_borrow.value, "500.0");
    assertEquals(token.utilization.value, "0.5");
    assert(typeof token.rate.supply === "string");
    assert(typeof token.rate.borrow === "string");
  });
});

Deno.test("mcp: unknown pool yields an isError envelope", async () => {
  await with_client(async (client) => {
    const result = await client.callTool({
      name: "get_pool",
      arguments: { pool: "P999" },
    });
    assertEquals(result.isError, true);
    const structured = result.structuredContent as Record<string, any>;
    assertEquals(structured.reason, "invalid_argument");
    assert(String(structured.message).includes("P000"));
  });
});
