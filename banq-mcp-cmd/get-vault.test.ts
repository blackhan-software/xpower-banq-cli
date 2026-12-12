import { assert, assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";
import {
  addr,
  fixture_handlers,
  S_POS_A,
  TOKEN_A,
  USER,
  VAULT_A,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";

Deno.test("mcp: get_vault reports vault accounting, fees, POL and wrapper", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_vault", {
      pool: "P000",
      token: "APOW",
    });
    assertEquals(data.pools[0].tokens.length, 1);
    const token = data.pools[0].tokens[0];
    assertEquals(token.symbol, "APOW");
    assertEquals(token.vault_reason, null);
    assertEquals(token.vault.address, addr(VAULT_A));
    assertEquals(token.vault.asset, addr(TOKEN_A));
    assertEquals(token.vault.share_symbol, "vAPOW");
    assertEquals(token.vault.share_decimals, 27);
    assertEquals(token.vault.total_assets.value, "1000.0");
    assertEquals(token.vault.total_supply.value, "500.0");
    assertEquals(token.vault.util.value, "0.5");
    assertEquals(token.vault.fee.entry.value, "0.001");
    assertEquals(token.vault.fee.entry_recipient, addr(USER));
    assertEquals(token.vault.fee.exit.value, "0.002");
    assertEquals(token.vault.fee.exit_recipient, addr(USER));
    assertEquals(token.vault.fee.pol_fetchable_share.value, "0.5");
    assertEquals(token.vault.pol.value, "5.0");
    assertEquals(token.vault.pol_fetchable.value, "2.0");
    assertEquals(token.vault.pol_fetched.value, "1.0");
    assertEquals(token.vault.pol_reason, null);
    assertEquals(token.wrapper.address, addr(WRAPPER_A));
    assertEquals(token.wrapper.asset, addr(S_POS_A));
    assertEquals(token.wrapper.symbol, "wsAPOW:XPOW");
    assertEquals(token.wrapper.decimals, 18);
    assertEquals(token.wrapper.total_assets.value, "50.0");
    assertEquals(token.wrapper.total_supply.value, "60.0");
    assertEquals(token.wrapper.delta_s, 60);
    assertEquals(token.wrapper_reason, null);
  });
});

Deno.test("mcp: get_vault reports a missing wrapper explicitly", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_vault", { pool: "P000" });
    const token_b = data.pools[0].tokens[1];
    assertEquals(token_b.symbol, "XPOW");
    assertEquals(token_b.wrapper, null);
    assertEquals(token_b.wrapper_reason, "no_wrapper");
  });
});

Deno.test("mcp: get_vault isolates a vault read failure", async () => {
  const handlers = fixture_handlers();
  handlers.delete(
    `${addr(VAULT_A).toLowerCase()}:asset()`,
  );
  await with_client(async (client) => {
    const data = await call_tool(client, "get_vault", { pool: "P000" });
    const token = data.pools[0].tokens[0];
    assertEquals(token.symbol, "APOW");
    assertEquals(token.vault, null);
    assert(typeof token.vault_reason === "string");
    assert(token.wrapper !== null);
  }, handlers);
});
