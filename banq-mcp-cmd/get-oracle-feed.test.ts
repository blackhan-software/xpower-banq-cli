import { assertEquals } from "@std/assert";
import type { ethers } from "ethers";

import { feed_of } from "./get-oracle-feed.ts";
import type { McpContext } from "./types.ts";

function fake_contract(
  getFeed: () => Promise<unknown>,
): ethers.Contract {
  return { getFeed } as unknown as ethers.Contract;
}

const ctx = { run: "v12a" } as McpContext;

Deno.test("mcp oracle feed: reports no feed without error fields", async () => {
  const O = fake_contract(() =>
    Promise.resolve(["0x0000000000000000000000000000000000000000", 30n])
  );
  assertEquals(await feed_of(ctx, O, "0x1", "0x2", 1n, 18), {
    address: null,
    updated_at: null,
    age_seconds: null,
    answer: null,
    reason: "no_feed",
    delta_s: 30,
    bid: null,
    ask: null,
    mid: null,
    spread_bps: null,
    quote_reason: "no_feed",
  });
});

Deno.test("mcp oracle feed: reports unavailable and invalid feed errors", async () => {
  const unavailable = await feed_of(
    ctx,
    fake_contract(() => Promise.reject(new Error("boom"))),
    "0x1",
    "0x2",
    1n,
    18,
  );
  assertEquals(unavailable.reason, "feed_unavailable");
  assertEquals(unavailable.error, "boom");
  assertEquals(unavailable.quote_reason, "feed_unavailable");
  assertEquals(unavailable.quote_error, "boom");

  const invalid = await feed_of(
    ctx,
    fake_contract(() => Promise.resolve(["not-an-address", null] as unknown[])),
    "0x1",
    "0x2",
    1n,
    18,
  );
  assertEquals(invalid.reason, "invalid_feed_address");
  assertEquals(typeof invalid.error, "string");
  assertEquals(invalid.quote_reason, "invalid_feed_address");
  assertEquals(invalid.quote_error, invalid.error);
  assertEquals(invalid.delta_s, null);
});
