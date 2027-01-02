// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";

Deno.test("mcp: get_rates reports utilization", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_rates", { pool: "P000" });
    assertEquals(data.pools[0].tokens[0].used_supply.value, "1000.0");
    assertEquals(data.pools[0].tokens[0].utilization.value, "0.5");
    assertEquals(
      data.pools[0].tokens[0].rate.supply,
      "0.024999999999999999",
    );
    assert(typeof data.pools[0].tokens[1].rate.borrow === "string");
  });
});

Deno.test("mcp: get_rates filters by token and rejects unknown ones", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_rates", { token: "APOW" });
    assertEquals(data.pools.length, 1);
    assertEquals(data.pools[0].tokens.length, 1);
    assertEquals(data.pools[0].tokens[0].symbol, "APOW");

    const result = await client.callTool({
      name: "get_rates",
      arguments: { token: "NOPE" },
    });
    assertEquals(result.isError, true);
    const structured = result.structuredContent as Record<string, any>;
    assertEquals(structured.reason, "invalid_argument");
    assert(String(structured.message).includes("valid: APOW, XPOW"));
  });
});
