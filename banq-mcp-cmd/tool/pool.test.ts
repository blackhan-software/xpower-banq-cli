// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "@std/assert";

import { call_tool, with_client } from "../../test/mcp/client.ts";
import { addr, TOKEN_A, TOKEN_B, USER } from "../../test/mcp/fixture.ts";
import type { McpContext } from "../types.ts";
import { resolve_pool_scope } from "./pool.ts";

Deno.test("mcp pool scope: resolves one pool or all pools sorted", async () => {
  const ctx = {
    registry: () =>
      Promise.resolve({
        pools: new Map([["P001", 2n], ["P000", 1n]]),
      }),
  } as unknown as McpContext;

  assertEquals(await resolve_pool_scope(ctx, "p000"), {
    pools: [{ name: "P000", address: 1n }],
    aggregate: false,
  });
  assertEquals(await resolve_pool_scope(ctx), {
    pools: [
      { name: "P000", address: 1n },
      { name: "P001", address: 2n },
    ],
    aggregate: true,
  });
});

Deno.test("mcp: token address works wherever a token symbol is accepted", async () => {
  await with_client(async (client) => {
    const rates = await call_tool(client, "get_rates", {
      pool: "P000",
      token: addr(TOKEN_A),
    });
    assertEquals(rates.pools[0].tokens[0].symbol, "APOW");

    const caps = await call_tool(client, "get_caps", {
      pool: "P000",
      token: addr(TOKEN_A),
      user: addr(USER),
    });
    assertEquals(caps.pools[0].tokens[0].symbol, "APOW");

    const vault = await call_tool(client, "get_vault", {
      pool: "P000",
      token: addr(TOKEN_B),
    });
    assertEquals(vault.pools[0].tokens[0].symbol, "XPOW");

    const pow = await call_tool(client, "get_pow_difficulty", {
      pool: "P000",
      mode: "supply",
      amount: "1",
      token: addr(TOKEN_A),
    });
    assertEquals(pow.tokens[0].symbol, "APOW");

    const oracle = await call_tool(client, "get_oracle", {
      pool: "P000",
      source: addr(TOKEN_A),
      target: addr(TOKEN_B),
    });
    assertEquals(oracle.directions[0].source.symbol, "APOW");
    assertEquals(oracle.directions[0].target.symbol, "XPOW");

    const not_in_pool = await client.callTool({
      name: "get_rates",
      arguments: { pool: "P000", token: addr(0xdeadbeefn) },
    });
    assertEquals(not_in_pool.isError, true);
    const structured = not_in_pool.structuredContent as Record<string, any>;
    assertEquals(structured.reason, "invalid_argument");
    assert(String(structured.message).includes("APOW, XPOW"));

    const malformed = await client.callTool({
      name: "get_rates",
      arguments: { pool: "P000", token: "0x123" },
    });
    assertEquals(malformed.isError, true);
  });
});

Deno.test("mcp: pool and oracle names accept lowercase input", async () => {
  await with_client(async (client) => {
    const pool = await call_tool(client, "get_pool", { pool: "p000" });
    assertEquals(pool.pool.name, "P000");
    assertEquals(pool.oracle.name, "T000");

    const config = await call_tool(client, "get_pool_config", { pool: "p000" });
    assertEquals(config.pool.name, "P000");

    const rates = await call_tool(client, "get_rates", { pool: "p000" });
    assertEquals(rates.pools[0].pool, "P000");

    const oracle = await call_tool(client, "get_oracle", { oracle: "t000" });
    assertEquals(oracle.pool.name, "P000");
    assertEquals(oracle.oracle.name, "T000");

    const roles = await call_tool(client, "list_roles", { pool: "p000" });
    assertEquals(roles.scope, "P000");
  });
});
