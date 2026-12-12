import { assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";
import { addr, POOL } from "../test/mcp/fixture.ts";

Deno.test("mcp: list_pools returns tokens, oracle and caps", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "list_pools");
    assertEquals(data.pools.length, 1);
    assertEquals(data.pools[0].pool, "P000");
    assertEquals(data.pools[0].address, addr(POOL));
    assertEquals(data.pools[0].oracle.name, "T000");
    assertEquals(data.pools[0].tokens.length, 2);
    assertEquals(data.pools[0].tokens[0].symbol, "APOW");
    assertEquals(data.pools[0].tokens[0].cap_supply.value, "1000000.0");
    assertEquals(data.pools[0].tokens[1].cap_supply.unlimited, true);
  });
});
