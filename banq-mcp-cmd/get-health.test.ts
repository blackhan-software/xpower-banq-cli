import { assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";
import { addr, USER } from "../test/mcp/fixture.ts";

Deno.test("mcp: get_health reports weight and ratio", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_health", { user: addr(USER) });
    const health = data.pools[0].health;
    assertEquals(health.wnav_supply.value, "1000.0");
    assertEquals(health.wnav_borrow.value, "900.0");
    assertEquals(health.ratio, "1.111111");
    assertEquals(health.ratio_reason, null);
    assertEquals(health.healthy, true);
  });
});
