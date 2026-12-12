import { assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";
import {
  addr,
  B_POS_A,
  S_POS_A,
  VAULT_A,
  WAD,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";

Deno.test("mcp: get_pool_config reports addresses, weights, lock params and models", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_pool_config", { pool: "P000" });
    assertEquals(data.pool.name, "P000");
    assertEquals(data.oracle.name, "T000");
    const [a, b] = data.tokens;
    assertEquals(a.symbol, "APOW");
    assertEquals(a.contracts.supply_position, addr(S_POS_A));
    assertEquals(a.contracts.borrow_position, addr(B_POS_A));
    assertEquals(a.contracts.vault, addr(VAULT_A));
    assertEquals(a.contracts.wrapper.address, addr(WRAPPER_A));
    assertEquals(a.contracts.wrapper.delta_s, 60);
    assertEquals(a.wrapper_reason, null);
    assertEquals(a.weights.supply, 120);
    assertEquals(a.weights.borrow, 80);
    assertEquals(a.weights.ltv, "1.500000");
    assertEquals(a.lock_params.bonus.value, "0.1");
    assertEquals(a.lock_params.malus.value, "0.2");
    assertEquals(a.models.supply.base, "0");
    assertEquals(a.models.supply.rate, (WAD / 10n).toString());
    assertEquals(a.models.supply.spread, (WAD / 10n).toString());
    assertEquals(a.models.supply.util, (9n * WAD / 10n).toString());
    assertEquals(a.models.borrow.util, (9n * WAD / 10n).toString());
    assertEquals(b.contracts.wrapper, null);
    assertEquals(b.wrapper_reason, "no_wrapper");
    assertEquals(b.weights.ltv, "0.555556");
  });
});
