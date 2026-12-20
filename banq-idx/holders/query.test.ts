import { assertEquals } from "@std/assert";
import {
  addr,
  fixture_handlers,
  fixture_registry,
  RUN,
  S_POS_A,
  TOKEN_A,
} from "../../test/mcp/fixture.ts";
import { HolderTestProvider } from "../../test/mcp/holder-provider.ts";
import { resolve_holder_query } from "./query.ts";

Deno.test("holder query: resolves symbol, pool and target", async () => {
  const provider = new HolderTestProvider(fixture_handlers(), 100, 10);
  const result = await resolve_holder_query({
    provider,
    run: RUN,
    registry: fixture_registry(),
    token: "apow",
    mode: "supply",
    wrapped: false,
  });
  assertEquals(result.ok, true);
  if (!result.ok) return;
  assertEquals(result.query.pool_name, "P000");
  assertEquals(result.query.token_symbol, "APOW");
  assertEquals(result.query.token_address, addr(TOKEN_A));
  assertEquals(result.query.target_address, addr(S_POS_A));
  assertEquals(result.query.decimals, 18);
});

Deno.test("holder query: resolves token address and reports failures", async () => {
  const provider = new HolderTestProvider(fixture_handlers(), 100, 10);
  const by_address = await resolve_holder_query({
    provider,
    run: RUN,
    registry: fixture_registry(),
    token: addr(TOKEN_A),
    mode: "supply",
    wrapped: false,
  });
  assertEquals(by_address.ok, true);
  if (by_address.ok) {
    assertEquals(by_address.query.token_symbol, "APOW");
  }
  const unknown_token = await resolve_holder_query({
    provider,
    run: RUN,
    registry: fixture_registry(),
    token: "NOPE",
    mode: "supply",
    wrapped: false,
  });
  assertEquals(unknown_token.ok, false);
  if (!unknown_token.ok) {
    assertEquals(unknown_token.failure.reason, "unknown_token");
  }
  const unknown_pool = await resolve_holder_query({
    provider,
    run: RUN,
    registry: fixture_registry(),
    pool: "P999",
    token: "APOW",
    mode: "supply",
    wrapped: false,
  });
  assertEquals(unknown_pool.ok, false);
  if (!unknown_pool.ok) {
    assertEquals(unknown_pool.failure.reason, "unknown_pool");
  }
});
