import { assertEquals } from "@std/assert";

import { pool_contract } from "../../contract/read/contracts.ts";
import {
  addr,
  fixture_handlers,
  FixtureProvider,
  POOL,
  RUN,
  TOKEN_A,
  WRAPPER_A,
} from "../../test/mcp/fixture.ts";
import { S_POS_A } from "../../test/mcp/fixture.ts";
import { resolve_holder_target } from "./target.ts";

Deno.test("holder target: resolves position total supply", async () => {
  const provider = new FixtureProvider(fixture_handlers());
  const POOL_CONTRACT = pool_contract(provider, RUN, POOL);
  const result = await resolve_holder_target({
    provider,
    run: RUN,
    pool: POOL_CONTRACT,
    token: TOKEN_A,
    wrapped: false,
    symbol: "APOW",
    position_address: addr(S_POS_A),
  });
  assertEquals(result.ok, true);
  if (!result.ok) return;
  assertEquals(result.target.address, addr(S_POS_A));
  assertEquals(result.target.total_supply_raw, 1_000n * 10n ** 18n);
  assertEquals(result.target.wrapper, null);
});

Deno.test("holder target: resolves wrapper metadata and failures", async () => {
  const provider = new FixtureProvider(fixture_handlers());
  const POOL_CONTRACT = pool_contract(provider, RUN, POOL);
  const ok = await resolve_holder_target({
    provider,
    run: RUN,
    pool: POOL_CONTRACT,
    token: TOKEN_A,
    wrapped: true,
    symbol: "APOW",
    position_address: addr(S_POS_A),
  });
  assertEquals(ok.ok, true);
  if (!ok.ok) return;
  assertEquals(ok.target.address, addr(WRAPPER_A));
  assertEquals(ok.target.wrapper?.symbol, "wsAPOW:XPOW");
  assertEquals(ok.target.wrapper?.total_supply, 60n * 10n ** 18n);

  const wrong_asset = await resolve_holder_target({
    provider,
    run: RUN,
    pool: POOL_CONTRACT,
    token: TOKEN_A,
    wrapped: true,
    symbol: "APOW",
    position_address: addr(S_POS_A + 1n),
  });
  assertEquals(wrong_asset.ok, false);
  if (wrong_asset.ok) return;
  assertEquals(wrong_asset.failure.reason, "wrapper_asset_mismatch");
});
