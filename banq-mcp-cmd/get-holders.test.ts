// deno-lint-ignore-file no-explicit-any require-await
import { assert, assertEquals } from "@std/assert";
import type { ethers } from "ethers";

import { call_tool, with_client } from "../test/mcp/client.ts";
import {
  addr,
  B_POS_A,
  fixture_handlers,
  S_POS_A,
  WAD,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";
import {
  HolderTestProvider,
  transfer_log,
} from "../test/mcp/holder-provider.ts";

const NOW = Date.UTC(2026, 0, 1, 0, 0, 10);

async function wait_for(
  check: () => boolean,
  timeout_ms = 2_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout_ms) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`condition not met within ${timeout_ms}ms`);
}

function holder_row(
  address: string,
  quantity: bigint | string,
): Record<string, string> {
  return {
    TokenHolderAddress: address,
    TokenHolderQuantity: typeof quantity === "bigint"
      ? quantity.toString()
      : quantity,
  };
}

function holder_response(
  result: unknown[],
  status = "1",
  message = "OK",
): Response {
  return new Response(JSON.stringify({ status, message, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const HOLDER_A = addr(0x3001n);
const HOLDER_B = addr(0x3002n);
const HOLDER_C = addr(0x3003n);

const TOOL_OPTIONS = {
  routescan_api_key: "test-key",
  routescan_now: () => NOW,
  routescan_ttl_ms: 180_000,
};

Deno.test("mcp get_holders: returns sorted supply holders and caches per page", async () => {
  const requests: string[] = [];
  const handlers = fixture_handlers();
  const fetch_stub = async (url: string) => {
    requests.push(url);
    return holder_response([
      holder_row(HOLDER_A, 100n * WAD),
      holder_row(HOLDER_C, "not-a-number"),
      holder_row(HOLDER_B, 300n * WAD),
      holder_row(HOLDER_C, 0n),
    ]);
  };
  await with_client(
    async (client, ctx) => {
      const data = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
      });
      assertEquals(ctx.holders_index.snapshot(addr(S_POS_A)).status, "idle");
      assertEquals(data.pool, "P000");
      assertEquals(data.token, "APOW");
      assertEquals(data.mode, "supply");
      assertEquals(data.wrapped, false);
      assertEquals(data.wrapper, null);
      assertEquals(data.contract, addr(S_POS_A));
      assertEquals(data.source, "routescan");
      assertEquals(data.total_supply.value, "1000.0");
      assertEquals(data.page, 1);
      assertEquals(data.limit, 10);
      assertEquals(data.has_more, false);
      assertEquals(data.partial, true);
      assertEquals(data.status, "partial");
      assertEquals(data.cached, false);
      assertEquals(data.holders.length, 2);
      assertEquals(data.holders[0].address, HOLDER_B);
      assertEquals(data.holders[0].balance.value, "300.0");
      assertEquals(data.holders[0].share, "0.300000");
      assertEquals(data.holders[1].address, HOLDER_A);
      assertEquals(data.holders[1].balance.value, "100.0");
      assertEquals(data.holders[1].share, "0.100000");
      assertEquals(requests.length, 1);
      const url = new URL(requests[0]);
      assertEquals(url.searchParams.get("action"), "tokenholderlist");
      assertEquals(url.searchParams.get("contractaddress"), addr(S_POS_A));
      assertEquals(url.searchParams.get("page"), "1");
      assertEquals(url.searchParams.get("offset"), "10");
      assertEquals(url.searchParams.get("apikey"), "test-key");

      const cached = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
      });
      assertEquals(cached.cached, true);
      assertEquals(cached.age_ms, 0);
      assertEquals(requests.length, 1);
    },
    handlers,
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

Deno.test("mcp get_holders: borrow mode targets the borrow position and forwards pagination", async () => {
  const requests: string[] = [];
  const fetch_stub = async (url: string) => {
    requests.push(url);
    return holder_response(
      Array.from(
        { length: 5 },
        (_, i) => holder_row(addr(0x4000n + BigInt(i)), BigInt(i + 1) * WAD),
      ),
    );
  };
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "borrow",
        page: 2,
        limit: 5,
      });
      assertEquals(data.mode, "borrow");
      assertEquals(data.contract, addr(B_POS_A));
      assertEquals(data.total_supply.value, "500.0");
      assertEquals(data.page, 2);
      assertEquals(data.limit, 5);
      assertEquals(data.has_more, true);
      assertEquals(data.partial, false);
      assertEquals(data.status, "ready");
      assertEquals(data.holders[0].balance.value, "5.0");
      assertEquals(data.holders[0].share, "0.010000");
      const url = new URL(requests[0]);
      assertEquals(url.searchParams.get("contractaddress"), addr(B_POS_A));
      assertEquals(url.searchParams.get("page"), "2");
      assertEquals(url.searchParams.get("offset"), "5");
    },
    fixture_handlers(),
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

Deno.test("mcp get_holders: wrapped mode returns wrapper share holders and converts to assets", async () => {
  const requests: string[] = [];
  const handlers = fixture_handlers();
  handlers.set(
    `${addr(WRAPPER_A).toLowerCase()}:convertToAssets(uint256)`,
    (args) => [BigInt(args[0]) * 2n],
  );
  const fetch_stub = async (url: string) => {
    requests.push(url);
    return holder_response([
      holder_row(HOLDER_A, 3n * WAD),
      holder_row(HOLDER_B, 1n * WAD),
    ]);
  };
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        wrapped: true,
      });
      assertEquals(data.wrapped, true);
      assertEquals(data.contract, addr(WRAPPER_A));
      assertEquals(data.total_supply.value, "60.0");
      assertEquals(data.wrapper.address, addr(WRAPPER_A));
      assertEquals(data.wrapper.asset, addr(S_POS_A));
      assertEquals(data.wrapper.symbol, "wsAPOW:XPOW");
      assertEquals(data.wrapper.decimals, 18);
      assertEquals(data.wrapper.total_supply.value, "60.0");
      assertEquals(data.wrapper.total_assets.value, "50.0");
      assertEquals(data.holders.length, 2);
      assertEquals(data.holders[0].address, HOLDER_A);
      assertEquals(data.holders[0].shares.value, "3.0");
      assertEquals(data.holders[0].assets.value, "6.0");
      assertEquals(data.holders[0].assets_reason, null);
      assertEquals(data.holders[0].share, "0.050000");
      assertEquals(data.holders[1].address, HOLDER_B);
      assertEquals(data.holders[1].shares.value, "1.0");
      assertEquals(data.holders[1].assets.value, "2.0");
      assertEquals(data.has_more, false);
      assertEquals(data.partial, false);
      assertEquals(data.status, "ready");
      const url = new URL(requests[0]);
      assertEquals(url.searchParams.get("contractaddress"), addr(WRAPPER_A));
      assert(url.searchParams.get("contractaddress") !== addr(S_POS_A));
    },
    handlers,
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

Deno.test("mcp get_holders: wrapped conversion failure keeps the row partial", async () => {
  const handlers = fixture_handlers();
  handlers.set(
    `${addr(WRAPPER_A).toLowerCase()}:convertToAssets(uint256)`,
    () => {
      throw new Error("boom");
    },
  );
  const fetch_stub = async () =>
    holder_response([holder_row(HOLDER_A, 3n * WAD)]);
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        wrapped: true,
      });
      assertEquals(data.holders[0].shares.value, "3.0");
      assertEquals(data.holders[0].assets, null);
      assertEquals(data.holders[0].assets_reason, "read_failed");
      assertEquals(data.partial, true);
      assertEquals(data.status, "partial");
    },
    handlers,
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

Deno.test("mcp get_holders: wrapped mode validates wrapper and mode", async () => {
  const fetch_stub = async () => holder_response([]);
  await with_client(
    async (client) => {
      const no_wrapper = await client.callTool({
        name: "get_holders",
        arguments: {
          pool: "P000",
          token: "XPOW",
          mode: "supply",
          wrapped: true,
        },
      });
      assertEquals(no_wrapper.isError, true);
      const no_wrapper_body = no_wrapper.structuredContent as Record<
        string,
        any
      >;
      assertEquals(no_wrapper_body.reason, "not_found");
      assert(String(no_wrapper_body.message).includes("no wrapper"));

      const borrow = await client.callTool({
        name: "get_holders",
        arguments: {
          pool: "P000",
          token: "APOW",
          mode: "borrow",
          wrapped: true,
        },
      });
      assertEquals(borrow.isError, true);
      const borrow_body = borrow.structuredContent as Record<string, any>;
      assertEquals(borrow_body.reason, "invalid_argument");
      assert(String(borrow_body.message).includes("supply mode"));
    },
    fixture_handlers(),
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

Deno.test("mcp get_holders: treats no records as empty and surfaces rate limits", async () => {
  let mode = "empty";
  const fetch_stub = async () => {
    if (mode === "empty") {
      return holder_response([], "0", "No records found");
    }
    return new Response("", { status: 429 });
  };
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
      });
      assertEquals(data.holders, []);
      assertEquals(data.has_more, false);
      assertEquals(data.partial, false);
      assertEquals(data.total_supply.value, "1000.0");

      mode = "429";
      const limited = await client.callTool({
        name: "get_holders",
        arguments: {
          pool: "P000",
          token: "APOW",
          mode: "supply",
          page: 2,
        },
      });
      assertEquals(limited.isError, false);
      const body = limited.structuredContent as Record<string, any>;
      assertEquals(body.source, "rpc");
      assertEquals(body.fallback, true);
      assertEquals(body.status, "indexing");
      assertEquals(body.holders, null);
      assertEquals(body.explorer_error.reason, "explorer_rate_limited");
      assert(!JSON.stringify(body).includes("test-key"));
    },
    fixture_handlers(),
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

Deno.test("mcp get_holders: Routescan failure warms the RPC index and serves its snapshot", async () => {
  const handlers = fixture_handlers();
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 1_000n * WAD,
      block: 20,
    }),
    transfer_log({
      address: addr(S_POS_A),
      from: HOLDER_A,
      to: HOLDER_B,
      value: 300n * WAD,
      block: 30,
    }),
    transfer_log({
      address: addr(S_POS_A),
      from: HOLDER_A,
      to: HOLDER_C,
      value: 100n * WAD,
      block: 40,
    }),
  ];
  const fetch_stub = async () => new Response("", { status: 429 });
  await with_client(
    async (client, ctx) => {
      const first = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
      });
      assertEquals(first.source, "rpc");
      assertEquals(first.fallback, true);
      assertEquals(first.status, "indexing");
      assertEquals(first.partial, true);
      assertEquals(first.holders, null);
      assertEquals(first.explorer_error.reason, "explorer_rate_limited");
      assertEquals(first.scan.range_covered, false);

      await wait_for(() =>
        ctx.holders_index.snapshot(addr(S_POS_A)).status === "ready"
      );
      const second = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
      });
      assertEquals(second.source, "rpc");
      assertEquals(second.fallback, true);
      assertEquals(second.status, "ready");
      assertEquals(second.partial, false);
      assertEquals(second.stale, false);
      assertEquals(second.contract, addr(S_POS_A));
      assertEquals(second.cached, true);
      assertEquals(second.age_ms, 0);
      assertEquals(second.total_supply.value, "1000.0");
      assertEquals(second.has_more, false);
      assertEquals(second.scan.range_covered, true);
      assertEquals(second.scan.deploy_block, 10);
      assertEquals(second.scan.indexed_to, 100);
      assertEquals(second.scan.head_block, 100);
      assertEquals(second.scan.holder_count, 3);
      assertEquals(second.explorer_error.reason, "explorer_rate_limited");
      assertEquals(second.holders.map((h: any) => h.address), [
        HOLDER_A,
        HOLDER_B,
        HOLDER_C,
      ]);
      assertEquals(second.holders.map((h: any) => h.balance.value), [
        "600.0",
        "300.0",
        "100.0",
      ]);
      assertEquals(second.holders.map((h: any) => h.share), [
        "0.600000",
        "0.300000",
        "0.100000",
      ]);

      const paged = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        limit: 2,
      });
      assertEquals(paged.holders.map((h: any) => h.address), [
        HOLDER_A,
        HOLDER_B,
      ]);
      assertEquals(paged.has_more, true);
      assertEquals(paged.partial, false);
      assertEquals(paged.status, "ready");

      const page2 = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        page: 2,
        limit: 2,
      });
      assertEquals(page2.holders.map((h: any) => h.address), [HOLDER_C]);
      assertEquals(page2.has_more, false);
      assertEquals(page2.partial, false);
      assertEquals(page2.status, "ready");
    },
    handlers,
    {
      ...TOOL_OPTIONS,
      routescan_fetch: fetch_stub,
      provider,
      holders_index_now: () => NOW,
      holders_index_refresh_ms: 180_000,
      holders_index_idle_ms: 600_000,
    },
  );
});

Deno.test("mcp get_holders: wrapped fallback uses wrapper transfer logs", async () => {
  const handlers = fixture_handlers();
  handlers.set(`${addr(WRAPPER_A).toLowerCase()}:totalSupply()`, () => [
    4n * WAD,
  ]);
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(WRAPPER_A),
      to: HOLDER_A,
      value: 3n * WAD,
      block: 20,
    }),
    transfer_log({
      address: addr(WRAPPER_A),
      to: HOLDER_B,
      value: 1n * WAD,
      block: 30,
    }),
  ];
  const fetch_stub = async () => new Response("", { status: 429 });
  await with_client(
    async (client, ctx) => {
      const first = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        wrapped: true,
      });
      assertEquals(first.status, "indexing");
      assertEquals(first.holders, null);

      await wait_for(() =>
        ctx.holders_index.snapshot(addr(WRAPPER_A)).status === "ready"
      );
      const data = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        wrapped: true,
      });
      assertEquals(data.source, "rpc");
      assertEquals(data.fallback, true);
      assertEquals(data.status, "ready");
      assertEquals(data.contract, addr(WRAPPER_A));
      assertEquals(data.total_supply.value, "4.0");
      assertEquals(data.wrapper.total_supply.value, "4.0");
      assertEquals(data.wrapper.total_assets.value, "50.0");
      assertEquals(data.holders.length, 2);
      assertEquals(data.holders[0].address, HOLDER_A);
      assertEquals(data.holders[0].shares.value, "3.0");
      assertEquals(data.holders[0].assets.value, "3.0");
      assertEquals(data.holders[0].share, "0.750000");
      assertEquals(data.holders[1].address, HOLDER_B);
      assertEquals(data.holders[1].shares.value, "1.0");
      assertEquals(data.holders[1].share, "0.250000");
      assertEquals(data.partial, false);
    },
    handlers,
    {
      ...TOOL_OPTIONS,
      routescan_fetch: fetch_stub,
      provider,
      holders_index_now: () => NOW,
      holders_index_refresh_ms: 180_000,
      holders_index_idle_ms: 600_000,
    },
  );
});

Deno.test("mcp get_holders: fallback error surfaces both explorer and RPC failures", async () => {
  const handlers = fixture_handlers();
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.fail_logs = true;
  const fetch_stub = async () => new Response("", { status: 429 });
  await with_client(
    async (client, ctx) => {
      const first = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
      });
      assertEquals(first.status, "indexing");
      await wait_for(() =>
        ctx.holders_index.snapshot(addr(S_POS_A)).status === "error"
      );
      const failed = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
      });
      assertEquals(failed.source, "rpc");
      assertEquals(failed.fallback, true);
      assertEquals(failed.status, "error");
      assertEquals(failed.partial, true);
      assertEquals(failed.holders, null);
      assertEquals(failed.explorer_error.reason, "explorer_rate_limited");
      assert(failed.last_error !== null);
      assertEquals(failed.reason, failed.last_error.reason);
      assertEquals(failed.scan.range_covered, false);
    },
    handlers,
    {
      ...TOOL_OPTIONS,
      routescan_fetch: fetch_stub,
      provider,
      holders_index_now: () => NOW,
      holders_index_refresh_ms: 180_000,
      holders_index_idle_ms: 600_000,
    },
  );
});

Deno.test("mcp get_holders: source rpc uses the RPC index without calling Routescan", async () => {
  const handlers = fixture_handlers();
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 1_000n * WAD,
      block: 20,
    }),
    transfer_log({
      address: addr(S_POS_A),
      from: HOLDER_A,
      to: HOLDER_B,
      value: 300n * WAD,
      block: 30,
    }),
    transfer_log({
      address: addr(S_POS_A),
      from: HOLDER_A,
      to: HOLDER_C,
      value: 100n * WAD,
      block: 40,
    }),
  ];
  let fetch_calls = 0;
  const fetch_stub = async () => {
    fetch_calls++;
    return holder_response([]);
  };
  await with_client(
    async (client, ctx) => {
      const first = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        source: "rpc",
      });
      assertEquals(fetch_calls, 0);
      assertEquals(first.source, "rpc");
      assertEquals(first.fallback, false);
      assertEquals(first.status, "indexing");
      assertEquals(first.holders, null);
      assert(!("explorer_error" in first));

      await wait_for(() =>
        ctx.holders_index.snapshot(addr(S_POS_A)).status === "ready"
      );
      const second = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        source: "rpc",
      });
      assertEquals(fetch_calls, 0);
      assertEquals(second.source, "rpc");
      assertEquals(second.fallback, false);
      assertEquals(second.status, "ready");
      assert(!("explorer_error" in second));
      assertEquals(second.holders.map((h: any) => h.address), [
        HOLDER_A,
        HOLDER_B,
        HOLDER_C,
      ]);
    },
    handlers,
    {
      ...TOOL_OPTIONS,
      routescan_fetch: fetch_stub,
      provider,
      holders_index_now: () => NOW,
      holders_index_refresh_ms: 180_000,
      holders_index_idle_ms: 600_000,
    },
  );
});

Deno.test("mcp get_holders: source routescan disables RPC fallback", async () => {
  const fetch_stub = async () => new Response("", { status: 429 });
  await with_client(
    async (client, ctx) => {
      const result = await client.callTool({
        name: "get_holders",
        arguments: {
          pool: "P000",
          token: "APOW",
          mode: "supply",
          source: "routescan",
        },
      });
      assertEquals(result.isError, true);
      const body = result.structuredContent as Record<string, any>;
      assertEquals(body.reason, "explorer_rate_limited");
      assertEquals(ctx.holders_index.snapshot(addr(S_POS_A)).status, "idle");
    },
    fixture_handlers(),
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

Deno.test("mcp get_holders: rejects wrapper asset mismatch", async () => {
  const handlers = fixture_handlers();
  // Make the wrapper point at the borrow position instead of the supply one.
  handlers.set(
    `${addr(WRAPPER_A).toLowerCase()}:asset()`,
    () => [addr(B_POS_A)],
  );
  const fetch_stub = async () => holder_response([]);
  await with_client(
    async (client) => {
      const result = await client.callTool({
        name: "get_holders",
        arguments: {
          pool: "P000",
          token: "APOW",
          mode: "supply",
          wrapped: true,
        },
      });
      assertEquals(result.isError, true);
      const body = result.structuredContent as Record<string, any>;
      assertEquals(body.reason, "invalid_argument");
      assert(String(body.message).includes("wraps"));
    },
    handlers,
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

class GatedDeployHolderProvider extends HolderTestProvider {
  readonly hit: Promise<void>;
  readonly release: () => void;
  readonly #gate: Promise<void>;
  readonly #mark_hit: () => void;
  readonly #address: string;
  #first = true;

  constructor(
    handlers = fixture_handlers(),
    head = 100,
    deploy_block = 10,
    gated_address = addr(S_POS_A),
  ) {
    super(handlers, head, deploy_block);
    this.#address = gated_address.toLowerCase();
    let release = () => {};
    this.#gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.release = release;
    let mark_hit = () => {};
    this.hit = new Promise<void>((resolve) => {
      mark_hit = resolve;
    });
    this.#mark_hit = mark_hit;
  }

  override async getCode(
    address: string,
    blockTag?: ethers.BlockTag,
  ): Promise<string> {
    if (this.#first && address.toLowerCase() === this.#address) {
      this.#first = false;
      this.#mark_hit();
      await this.#gate;
    }
    return await super.getCode(address, blockTag);
  }
}

Deno.test("mcp get_holders: source rpc exposes deploy progress and retryable warm-up timeout", async () => {
  const handlers = fixture_handlers();
  const provider = new GatedDeployHolderProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: addr(0x5001n),
      value: 1_000n * WAD,
      block: 20,
    }),
  ];
  await with_client(
    async (client, ctx) => {
      try {
        const initial = await call_tool(client, "get_holders", {
          pool: "P000",
          token: "APOW",
          mode: "supply",
          source: "rpc",
        });
        assertEquals(initial.status, "indexing");
        assertEquals(initial.holders, null);
        await provider.hit;
        await wait_for(() =>
          ctx.holders_index.snapshot(addr(S_POS_A)).phase ===
            "resolving_deploy"
        );
        const progress = await call_tool(client, "get_holders", {
          pool: "P000",
          token: "APOW",
          mode: "supply",
          source: "rpc",
        });
        assertEquals(progress.status, "indexing");
        assertEquals(progress.phase, "resolving_deploy");
        assertEquals(progress.partial, true);
        assertEquals(progress.holders, null);
        assertEquals(progress.scan.phase, "resolving_deploy");
        assertEquals(progress.scan.head_block, 100);
        assertEquals(progress.scan.deploy_block, null);
        assert(progress.retry_after_ms > 0);

        await wait_for(() =>
          ctx.holders_index.snapshot(addr(S_POS_A)).status === "error"
        );
        const failed = await call_tool(client, "get_holders", {
          pool: "P000",
          token: "APOW",
          mode: "supply",
          source: "rpc",
        });
        assertEquals(failed.status, "error");
        assertEquals(failed.phase, "error");
        assertEquals(failed.reason, "timeout");
        assertEquals(failed.last_error.reason, "timeout");
        assertEquals(failed.holders, null);
        assertEquals(failed.scan.phase, "error");
        assertEquals(failed.scan.head_block, 100);
        assertEquals(failed.scan.deploy_block, null);
        assert(failed.retry_after_ms > 0);
        assert(String(failed.last_error.message).includes("retry"));
      } finally {
        provider.release();
      }
    },
    handlers,
    {
      ...TOOL_OPTIONS,
      routescan_fetch: async () => new Response("", { status: 429 }),
      provider,
      holders_index_warmup_ms: 250,
      holders_index_now: () => NOW,
      holders_index_refresh_ms: 180_000,
      holders_index_idle_ms: 600_000,
    },
  );
});

Deno.test("mcp get_holders: healthy wrapped pagination is not partial", async () => {
  const handlers = fixture_handlers();
  const fetch_stub = async () =>
    holder_response([holder_row(HOLDER_A, 3n * WAD)]);
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        wrapped: true,
        limit: 1,
      });
      assertEquals(data.holders.length, 1);
      assertEquals(data.has_more, true);
      assertEquals(data.partial, false);
      assertEquals(data.status, "ready");
    },
    handlers,
    { ...TOOL_OPTIONS, routescan_fetch: fetch_stub },
  );
});

Deno.test("mcp get_holders: stale RPC snapshot stays stale/partial with holders", async () => {
  const handlers = fixture_handlers();
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 1_000n * WAD,
      block: 20,
    }),
  ];
  let now = NOW;
  await with_client(
    async (client, ctx) => {
      const first = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        source: "rpc",
      });
      assertEquals(first.status, "indexing");
      await wait_for(() =>
        ctx.holders_index.snapshot(addr(S_POS_A)).status === "ready"
      );
      const ready = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        source: "rpc",
      });
      assertEquals(ready.status, "ready");
      assertEquals(ready.partial, false);
      assertEquals(ready.stale, false);

      provider.fail_logs = true;
      now += 180_000;
      await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        source: "rpc",
      });
      await wait_for(() =>
        ctx.holders_index.snapshot(addr(S_POS_A)).stale === true
      );
      const stale = await call_tool(client, "get_holders", {
        pool: "P000",
        token: "APOW",
        mode: "supply",
        source: "rpc",
      });
      assertEquals(stale.status, "stale");
      assertEquals(stale.partial, true);
      assertEquals(stale.stale, true);
      assertEquals(stale.holders.length, 1);
      assertEquals(stale.last_error.reason, "internal");
      assertEquals(stale.reason, "internal");
    },
    handlers,
    {
      ...TOOL_OPTIONS,
      routescan_fetch: async () => new Response("", { status: 429 }),
      provider,
      holders_index_now: () => now,
      holders_index_refresh_ms: 180_000,
      holders_index_idle_ms: 600_000,
    },
  );
});

Deno.test("mcp get_holders: description distinguishes partial from pagination", async () => {
  await with_client(async (client) => {
    const { tools } = await client.listTools();
    const tool = tools.find((item) => item.name === "get_holders");
    const description = String(tool?.description ?? "");
    assert(description.includes("not page"));
    assert(description.includes("has_more"));
  });
});
