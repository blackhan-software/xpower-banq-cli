// deno-lint-ignore-file require-await
import { assertEquals, assertRejects } from "@std/assert";

import { McpError } from "./mcp-errors.ts";
import { RoutescanHolderList } from "./mcp-routescan.ts";
import {
  addr,
  B_POS_A,
  CHAIN_ID,
  S_POS_A,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";

const NOW = Date.UTC(2026, 0, 1, 0, 0, 10);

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

Deno.test("mcp routescan: caches for 3 minutes and refreshes with a new minute code", async () => {
  let now = Date.UTC(2026, 0, 1, 0, 0, 10);
  const urls: string[] = [];
  let calls = 0;
  const client = new RoutescanHolderList({
    network: "testnet",
    chain_id: CHAIN_ID,
    api_key: "secret",
    ttl_ms: 180_000,
    timeout_ms: 1_000,
    now: () => now,
    fetch: async (url) => {
      calls++;
      urls.push(url);
      return holder_response([holder_row(HOLDER_A, 10n)]);
    },
  });
  const first = await client.list(addr(S_POS_A), 1, 10);
  assertEquals(first.cached, false);
  assertEquals(first.age_ms, 0);
  assertEquals(first.holders.length, 1);
  assertEquals(first.holders[0].address, HOLDER_A);
  assertEquals(first.holders[0].quantity, 10n);
  const first_url = new URL(urls[0]);
  assertEquals(first_url.searchParams.get("module"), "token");
  assertEquals(first_url.searchParams.get("action"), "tokenholderlist");
  assertEquals(first_url.searchParams.get("contractaddress"), addr(S_POS_A));
  assertEquals(first_url.searchParams.get("page"), "1");
  assertEquals(first_url.searchParams.get("offset"), "10");
  assertEquals(first_url.searchParams.get("apikey"), "secret");
  assertEquals(first_url.searchParams.get("code"), "2026-01-01T00:00");

  now += 60_000;
  const second = await client.list(addr(S_POS_A), 1, 10);
  assertEquals(second.cached, true);
  assertEquals(second.age_ms, 60_000);
  assertEquals(calls, 1);

  now += 120_000;
  const third = await client.list(addr(S_POS_A), 1, 10);
  assertEquals(third.cached, false);
  assertEquals(calls, 2);
  assertEquals(new URL(urls[1]).searchParams.get("code"), "2026-01-01T00:03");
});

Deno.test("mcp routescan: coalesces concurrent requests", async () => {
  let calls = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const client = new RoutescanHolderList({
    network: "testnet",
    chain_id: CHAIN_ID,
    ttl_ms: 180_000,
    timeout_ms: 1_000,
    now: () => NOW,
    fetch: async () => {
      calls++;
      await gate;
      return holder_response([holder_row(HOLDER_A, 10n)]);
    },
  });
  const first = client.list(addr(S_POS_A), 1, 10);
  const second = client.list(addr(S_POS_A), 1, 10);
  release();
  const [a, b] = await Promise.all([first, second]);
  assertEquals(calls, 1);
  assertEquals(a.holders.length, 1);
  assertEquals(b.holders.length, 1);
});

Deno.test("mcp routescan: 429 maps to rate limited, is not retried or cached", async () => {
  let calls = 0;
  const client = new RoutescanHolderList({
    network: "testnet",
    chain_id: CHAIN_ID,
    timeout_ms: 1_000,
    now: () => NOW,
    fetch: async () => {
      calls++;
      if (calls === 1) return new Response("", { status: 429 });
      return holder_response([holder_row(HOLDER_A, 10n)]);
    },
  });
  const error = await assertRejects(
    () => client.list(addr(S_POS_A), 1, 10),
    McpError,
    "rate limited",
  );
  assertEquals((error as McpError).reason, "explorer_rate_limited");
  assertEquals(calls, 1);
  const ok = await client.list(addr(S_POS_A), 1, 10);
  assertEquals(ok.cached, false);
  assertEquals(calls, 2);
});

Deno.test("mcp routescan: retries a transient 5xx once", async () => {
  let calls = 0;
  const client = new RoutescanHolderList({
    network: "testnet",
    chain_id: CHAIN_ID,
    timeout_ms: 1_000,
    now: () => NOW,
    fetch: async () => {
      calls++;
      if (calls === 1) return new Response("", { status: 503 });
      return holder_response([holder_row(HOLDER_A, 10n)]);
    },
  });
  const page = await client.list(addr(S_POS_A), 1, 10);
  assertEquals(calls, 2);
  assertEquals(page.holders.length, 1);
  assertEquals(page.cached, false);
});

Deno.test("mcp routescan: cache is bounded and clear invalidates it", async () => {
  let calls = 0;
  const client = new RoutescanHolderList({
    network: "testnet",
    chain_id: CHAIN_ID,
    max_entries: 2,
    ttl_ms: 180_000,
    timeout_ms: 1_000,
    now: () => NOW,
    fetch: async () => {
      calls++;
      return holder_response([holder_row(HOLDER_A, 10n)]);
    },
  });
  await client.list(addr(S_POS_A), 1, 10);
  await client.list(addr(B_POS_A), 1, 10);
  await client.list(addr(S_POS_A), 1, 10);
  assertEquals(calls, 2);
  await client.list(addr(WRAPPER_A), 1, 10);
  assertEquals(calls, 3);
  // B_POS_A was the least recently used entry and was evicted.
  const refetch = await client.list(addr(B_POS_A), 1, 10);
  assertEquals(refetch.cached, false);
  assertEquals(calls, 4);
  client.clear();
  const after_clear = await client.list(addr(S_POS_A), 1, 10);
  assertEquals(after_clear.cached, false);
  assertEquals(calls, 5);
});
