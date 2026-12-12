import { assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";
import {
  addr,
  fixture_handlers,
  S_POS_A,
  USER,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";

Deno.test("mcp: get_position reports balances, totals, locks and wrapped shares", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_position", {
      user: addr(USER),
    });
    const token = data.pools[0].tokens[0];
    assertEquals(data.pools[0].pool, "P000");
    assertEquals(token.supply.value, "100.0");
    assertEquals(token.borrow.value, "100.0");
    assertEquals(token.supply_total.value, "110.0");
    assertEquals(token.borrow_total.value, "120.0");
    assertEquals(token.supply_lock.total.value, "20.0");
    assertEquals(token.supply_lock.depth.value, "10.0");
    assertEquals(token.supply_lock.perma.value, "0.0");
    assertEquals(token.borrow_lock.total.value, "30.0");
    assertEquals(token.borrow_lock.depth.value, "5.0");
    assertEquals(token.borrow_lock.perma.value, "0.0");
    assertEquals(token.pool_lock.supply.total.value, "300.0");
    assertEquals(token.pool_lock.borrow.total.value, "400.0");
    assertEquals(token.wrapped.address, addr(WRAPPER_A));
    assertEquals(token.wrapped.asset, addr(S_POS_A));
    assertEquals(token.wrapped.symbol, "wsAPOW:XPOW");
    assertEquals(token.wrapped.decimals, 18);
    assertEquals(token.wrapped.shares.value, "4.0");
    assertEquals(token.wrapped.assets.value, "4.0");
    assertEquals(token.wrapped.total_assets.value, "50.0");
    assertEquals(token.wrapped.delta_s, 60);
    assertEquals(token.wrapped_reason, null);
    const no_wrapper = data.pools[0].tokens[1];
    assertEquals(no_wrapper.wrapped, null);
    assertEquals(no_wrapper.wrapped_reason, "no_wrapper");
  });
});

Deno.test("mcp: get_position isolates a wrapper read failure", async () => {
  const handlers = fixture_handlers();
  handlers.delete(
    `${addr(WRAPPER_A).toLowerCase()}:asset()`,
  );
  await with_client(async (client) => {
    const data = await call_tool(client, "get_position", { user: addr(USER) });
    const token = data.pools[0].tokens[0];
    assertEquals(token.supply.value, "100.0");
    assertEquals(token.wrapped, null);
    assertEquals(token.wrapped_reason, "read_failed");
  }, handlers);
});
