// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";
import { addr, USER } from "../test/mcp/fixture.ts";

Deno.test("mcp: get_caps reports headroom and unlimited sentinel", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_caps", { pool: "P000" });
    const [a, b] = data.pools[0].tokens;
    assertEquals(a.cap_supply.value, "1000000.0");
    assertEquals(a.headroom_supply.value, "999000.0");
    assertEquals(a.headroom_borrow.value, "499500.0");
    assertEquals(a.user_cap_supply, null);
    assertEquals(a.user_cap_borrow, null);
    assertEquals(b.cap_supply.unlimited, true);
    assertEquals(b.headroom_supply.value, null);
    assertEquals(b.headroom_supply.reason, "unlimited");
  });
});

Deno.test("mcp: get_caps reports user remaining room and filters by token", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_caps", {
      pool: "P000",
      token: "APOW",
      user: addr(USER),
    });
    assertEquals(data.pools[0].tokens.length, 1);
    const token = data.pools[0].tokens[0];
    assertEquals(token.symbol, "APOW");
    assertEquals(token.user_cap_supply.value, "250000.0");
    assertEquals(token.user_cap_supply.delta_s, 60);
    assertEquals(token.user_cap_borrow.value, "100000.0");
    assertEquals(token.user_cap_borrow.delta_s, 0);

    const result = await client.callTool({
      name: "get_caps",
      arguments: { token: "NOPE" },
    });
    assertEquals(result.isError, true);
    const structured = result.structuredContent as Record<string, any>;
    assertEquals(structured.reason, "invalid_argument");
    assert(String(structured.message).includes("valid: APOW, XPOW"));
  });
});
