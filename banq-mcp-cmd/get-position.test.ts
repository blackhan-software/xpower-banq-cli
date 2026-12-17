import { assert, assertEquals } from "@std/assert";
import { ethers } from "ethers";

import { pool_abi } from "../contract/abi/abis.ts";
import { call_tool, with_client } from "../test/mcp/client.ts";
import {
  addr,
  fixture_handlers,
  fixture_registry,
  FixtureProvider,
  POOL,
  RUN,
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

const TOKENS_SELECTOR = new ethers.Interface(pool_abi(RUN)).getFunction(
  "tokens",
)!.selector;

function multi_pool_registry(count = 7) {
  const base = fixture_registry();
  const pools = new Map<string, bigint>();
  for (let i = 0; i < count; i++) {
    pools.set(`P${String(i).padStart(3, "0")}`, POOL);
  }
  return { ...base, pools };
}

class DelayedTokensProvider extends FixtureProvider {
  readonly delay_ms: number;
  active = 0;
  max_active = 0;
  tokens_calls = 0;

  constructor(
    handlers = fixture_handlers(),
    delay_ms = 20,
  ) {
    super(handlers);
    this.delay_ms = delay_ms;
  }

  override async call(tx: ethers.TransactionRequest): Promise<string> {
    if (String(tx.data ?? "").startsWith(TOKENS_SELECTOR)) {
      this.tokens_calls++;
      this.active++;
      this.max_active = Math.max(this.max_active, this.active);
      try {
        await new Promise((resolve) => setTimeout(resolve, this.delay_ms));
        return await super.call(tx);
      } finally {
        this.active--;
      }
    }
    return await super.call(tx);
  }
}

Deno.test("mcp: get_position aggregates pools with bounded concurrency", async () => {
  const handlers = fixture_handlers();
  const provider = new DelayedTokensProvider(handlers, 20);
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_position", {
        user: addr(USER),
      }) as { pools: Array<{ pool: string; tokens: unknown[] }> };
      assertEquals(
        data.pools.map((pool) => pool.pool),
        ["P000", "P001", "P002", "P003", "P004", "P005", "P006"],
      );
      assertEquals(provider.tokens_calls, 7);
      assert(
        provider.max_active > 1 && provider.max_active <= 4,
        `expected bounded pool concurrency 2..4, saw ${provider.max_active}`,
      );
      for (const pool of data.pools) {
        assertEquals(pool.tokens.length, 2);
      }
    },
    handlers,
    {
      provider,
      registry: () => Promise.resolve(multi_pool_registry()),
      aggregate_timeout_ms: 5_000,
    },
  );
});

class GatedTokensProvider extends FixtureProvider {
  readonly hit: Promise<void>;
  readonly release: () => void;
  readonly #gate: Promise<void>;
  readonly #mark_hit: () => void;
  active = 0;

  constructor(handlers = fixture_handlers()) {
    super(handlers);
    let mark_hit = () => {};
    this.hit = new Promise<void>((resolve) => {
      mark_hit = resolve;
    });
    this.#mark_hit = mark_hit;
    let release = () => {};
    this.#gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.release = release;
  }

  override async call(tx: ethers.TransactionRequest): Promise<string> {
    if (String(tx.data ?? "").startsWith(TOKENS_SELECTOR)) {
      this.active++;
      if (this.active >= 4) this.#mark_hit();
      try {
        await this.#gate;
        return await super.call(tx);
      } finally {
        this.active--;
      }
    }
    return await super.call(tx);
  }
}

Deno.test("mcp: get_position timeout reports active aggregate stages", async () => {
  const handlers = fixture_handlers();
  const provider = new GatedTokensProvider(handlers);
  await with_client(
    async (client) => {
      try {
        const pending = client.callTool({
          name: "get_position",
          arguments: { user: addr(USER) },
        });
        await provider.hit;
        const result = await pending;
        assert(result.isError);
        const body = result.structuredContent as {
          reason: string;
          message: string;
        };
        assertEquals(body.reason, "timeout");
        assert(
          String(body.message).includes("get_position aggregate read exceeded"),
        );
        assert(String(body.message).includes("completing 0/7 pool(s)"));
        assert(String(body.message).includes("active:"));
        assert(String(body.message).includes("tokens"));
      } finally {
        provider.release();
      }
    },
    handlers,
    {
      provider,
      registry: () => Promise.resolve(multi_pool_registry()),
      aggregate_timeout_ms: 50,
    },
  );
});
