import { assert, assertEquals } from "@std/assert";

import {
  addr,
  fixture_handlers,
  FixtureProvider,
  ORACLE,
  POOL,
  RUN,
  S_POS_A,
  TOKEN_A,
  TOKEN_B,
  USER,
  WAD,
  WRAPPER_A,
} from "../../test/mcp/fixture.ts";
import {
  fresh_of,
  oracle_contract,
  param_of,
  pool_contract,
  position_contract,
  stale_of,
  wrapper_contract,
} from "./contracts.ts";
import { read_rate_model, read_token_market } from "./market.ts";
import {
  read_oracle_limit,
  read_oracle_quote,
  read_retwap_sample,
  retwap_key,
} from "./oracle.ts";
import {
  read_health,
  read_position_balances,
  read_position_state,
} from "./position.ts";
import {
  read_wrapper_info,
  read_wrapper_position,
  read_wrapper_ref,
} from "./wrapper.ts";

const fixturePool = () => {
  const handlers = fixture_handlers();
  const provider = new FixtureProvider(handlers);
  return { handlers, provider, pool: pool_contract(provider, RUN, POOL) };
};
const fixtureOracle = () => {
  const provider = new FixtureProvider(fixture_handlers());
  return { provider, oracle: oracle_contract(provider, RUN, ORACLE) };
};

Deno.test("read contracts: factories and version shims", async () => {
  const { provider } = fixturePool();
  const o = oracle_contract(provider, RUN, ORACLE);
  const v11a_position = {
    parameterOf: () => Promise.resolve(WAD / 10n),
  } as unknown as Parameters<typeof param_of>[0];
  assertEquals(
    await param_of(v11a_position, "v11a", 0x20n),
    WAD / 10n,
  );
  assertEquals(
    await param_of(
      position_contract(provider, "v11c", addr(S_POS_A)),
      "v11c",
      0x20n,
    ),
    WAD / 10n,
  );
  const r = retwap_key(addr(TOKEN_A), addr(TOKEN_B));
  assertEquals(r.length, 66);
  assertEquals(await fresh_of(o, "v11c", addr(TOKEN_A), addr(TOKEN_B)), true);
  assertEquals(await stale_of(o, "v11c", addr(TOKEN_A), addr(TOKEN_B)), false);
  assertEquals(await stale_of(o, "v11a", addr(TOKEN_A), addr(TOKEN_B)), null);
});

Deno.test("read oracle: fresh and stale are independent predicates", async () => {
  for (const fresh of [true, false]) {
    for (const stale of [true, false]) {
      const contract = {
        fresh: () => Promise.resolve(fresh),
        refreshed: () => Promise.resolve(fresh),
        stale: () => Promise.resolve(stale),
      } as unknown as Parameters<typeof fresh_of>[0];
      assertEquals(
        await fresh_of(contract, "v11c", addr(TOKEN_A), addr(TOKEN_B)),
        fresh,
      );
      assertEquals(
        await stale_of(contract, "v11c", addr(TOKEN_A), addr(TOKEN_B)),
        stale,
      );
      assertEquals(
        await fresh_of(contract, "v11a", addr(TOKEN_A), addr(TOKEN_B)),
        fresh,
      );
      assertEquals(
        await stale_of(contract, "v11a", addr(TOKEN_A), addr(TOKEN_B)),
        null,
      );
    }
  }
});

Deno.test("read wrapper: resolves metadata and user position", async () => {
  const { provider, pool } = fixturePool();
  const ref = await read_wrapper_ref(pool, TOKEN_A);
  assertEquals(ref.ok, true);
  if (ref.ok) assertEquals(ref.ref.address, addr(WRAPPER_A));
  const info = await read_wrapper_info(pool, TOKEN_A);
  assertEquals(info.ok, true);
  if (info.ok) {
    assertEquals(info.wrapper.address, addr(WRAPPER_A));
    assertEquals(info.wrapper.symbol, "wsAPOW:XPOW");
    assertEquals(info.wrapper.total_assets, 50n * WAD);
    assertEquals(info.wrapper.delta_s, 60);
  }
  const wrapped = await read_wrapper_position(pool, TOKEN_A, USER);
  assertEquals(wrapped.ok, true);
  if (wrapped.ok) {
    assertEquals(wrapped.wrapper.shares, 4n * WAD);
    assertEquals(wrapped.wrapper.assets, 4n * WAD);
  }
  const none = await read_wrapper_ref(pool, TOKEN_B);
  assertEquals(none.ok, false);
  if (!none.ok) assertEquals(none.reason, "no_wrapper");
  const contract = wrapper_contract(provider, addr(WRAPPER_A));
  assertEquals(await contract.symbol(), "wsAPOW:XPOW");
});

Deno.test("read wrapper: failure reasons", async () => {
  const { handlers, pool } = fixturePool();
  handlers.delete(`${addr(POOL).toLowerCase()}:wrapperOf(address)`);
  const unavailable = await read_wrapper_ref(pool, TOKEN_A);
  assertEquals(unavailable.ok, false);
  if (!unavailable.ok) assertEquals(unavailable.reason, "wrapper_unavailable");

  const p2 = {
    wrapperOf: () => Promise.resolve(["not-an-address", 0n]),
  } as unknown as import("ethers").ethers.Contract;
  const invalid = await read_wrapper_ref(p2, TOKEN_A);
  assertEquals(invalid.ok, false);
  if (!invalid.ok) assertEquals(invalid.reason, "invalid_wrapper_address");

  const h3 = fixture_handlers();
  h3.delete(`${addr(WRAPPER_A).toLowerCase()}:asset()`);
  const p3 = pool_contract(new FixtureProvider(h3), RUN, POOL);
  const failed = await read_wrapper_info(p3, TOKEN_A);
  assertEquals(failed.ok, false);
  if (!failed.ok) assertEquals(failed.reason, "read_failed");
});

Deno.test("read position: health, balances and lock state", async () => {
  const { provider, pool } = fixturePool();
  const health = await read_health(pool, USER);
  assertEquals(health.wnav_supply, 1000n * WAD);
  assertEquals(health.wnav_borrow, 900n * WAD);
  const balances = await read_position_balances(
    provider,
    pool,
    RUN,
    TOKEN_A,
    USER,
  );
  assertEquals(balances.supply, 100n * WAD);
  assertEquals(balances.borrow, 100n * WAD);
  assertEquals(balances.supply_position, addr(S_POS_A));
  const state = await read_position_state(
    provider,
    pool,
    RUN,
    TOKEN_A,
    USER,
    1n,
  );
  assertEquals(state.supply_total, 110n * WAD);
  assertEquals(state.borrow_total, 120n * WAD);
  assertEquals(state.supply_lock.total, 20n * WAD);
  assertEquals(state.pool_supply_lock.total, 300n * WAD);
});

Deno.test("read market: model, rates and caps", async () => {
  const { provider, pool } = fixturePool();
  const model = await read_rate_model(
    position_contract(provider, RUN, addr(S_POS_A)),
  );
  assertEquals(model.rate, WAD / 10n);
  const market = await read_token_market(provider, RUN, pool, TOKEN_A);
  assertEquals(market.cap_supply.limit, 1_000_000n * WAD);
  assertEquals(market.cap_borrow.limit, 500_000n * WAD);
  assertEquals(market.used_supply, 1_000n * WAD);
  assertEquals(market.used_borrow, 500n * WAD);
  assertEquals(market.utilization, WAD / 2n);
  assertEquals(
    await position_contract(provider, RUN, addr(S_POS_A)).totalSupply(),
    1_000n * WAD,
  );
  assert(market.supply_rate.length > 0);
  assert(market.borrow_rate.length > 0);
});

Deno.test("read oracle: quote, sample and limit", async () => {
  const { oracle } = fixtureOracle();
  const quote = await read_oracle_quote(
    oracle,
    WAD,
    addr(TOKEN_A),
    addr(TOKEN_B),
  );
  assertEquals(quote.quote, 2n * WAD);
  assertEquals(quote.bid, 19n * WAD / 10n);
  assertEquals(quote.ask, 21n * WAD / 10n);
  assertEquals(quote.mid, 2n * WAD);
  assertEquals(quote.spread_bps, 1000);
  assertEquals(await read_retwap_sample(oracle, addr(TOKEN_A), addr(TOKEN_B)), {
    delta: 0,
    pending: false,
  });
  assertEquals(await read_oracle_limit(oracle, RUN), 3600);
});
