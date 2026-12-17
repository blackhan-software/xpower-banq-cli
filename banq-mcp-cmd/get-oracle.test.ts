// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "@std/assert";
import { ethers } from "ethers";

import { oracle_abi } from "../contract/abi/abis.ts";
import { call_tool, with_client } from "../test/mcp/client.ts";
import {
  addr,
  FEED,
  fixture_handlers,
  ORACLE,
  RUN,
  TOKEN_A,
  TOKEN_B,
} from "../test/mcp/fixture.ts";

Deno.test("mcp: get_oracle reports both directions, feed quote, freshness and retwap sample", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "get_oracle", { pool: "P000" });
    assertEquals(data.pool.name, "P000");
    assertEquals(data.oracle.limit_s, 3600);
    assertEquals(data.oracle.limit_reason, null);
    assertEquals(data.oracle.refresh_difficulty, "12");
    assertEquals(data.oracle.refresh_difficulty_reason, null);
    assertEquals(data.fresh, true);
    assertEquals(data.stale, false);
    assertEquals(data.feed_fresh, true);
    assertEquals(data.feed_stale, false);
    assertEquals(data.directions.length, 2);
    const [forward] = data.directions;
    assertEquals(forward.source.symbol, "APOW");
    assertEquals(forward.target.symbol, "XPOW");
    assertEquals(forward.quote.value, "2.0");
    assertEquals(forward.bid.value, "1.9");
    assertEquals(forward.ask.value, "2.1");
    assertEquals(forward.mid.value, "2.0");
    assertEquals(forward.spread_bps, 1000);
    assertEquals(forward.feed.address, addr(FEED));
    assertEquals(forward.feed.reason, null);
    assertEquals(forward.feed.delta_s, 0);
    assertEquals(forward.feed.bid.value, "1.95");
    assertEquals(forward.feed.ask.value, "2.05");
    assertEquals(forward.feed.mid.value, "2.0");
    assertEquals(forward.feed.spread_bps, 500);
    assertEquals(forward.feed.quote_reason, null);
    assert(forward.feed.updated_at !== null);
    assertEquals(forward.oracle_vs_feed_pct, "0.000000");
    assertEquals(forward.sample.pending, false);
    assertEquals(forward.sample.age_seconds, 3600);
    assertEquals(forward.sample.reason, null);
    assert(forward.sample.sampled_at !== null);
    assertEquals(forward.feed_fresh, true);
    assertEquals(forward.feed_stale, false);
    assertEquals(data.partial, false);
    assertEquals(data.errors.length, 0);
  });
});

Deno.test("mcp: get_oracle keeps partial results with a structured revert", async () => {
  const handlers = fixture_handlers();
  const iface = new ethers.Interface(oracle_abi(RUN));
  const missing = iface.encodeErrorResult("MissingQuote", [
    addr(TOKEN_B),
    addr(TOKEN_A),
  ]);
  handlers.set(
    `${addr(ORACLE).toLowerCase()}:getQuote(uint256,address,address)`,
    (args) => {
      if (ethers.getAddress(String(args[2])) === addr(TOKEN_A)) {
        throw Object.assign(new Error("execution reverted"), {
          code: "CALL_EXCEPTION",
          data: missing,
          shortMessage: "execution reverted",
        });
      }
      return [2n * 10n ** 18n];
    },
  );
  await with_client(async (client) => {
    const result = await client.callTool({
      name: "get_oracle",
      arguments: { pool: "P000" },
    });
    assertEquals(result.isError, false);
    const data = result.structuredContent as Record<string, any>;
    assertEquals(data.partial, true);
    assertEquals(data.fresh, null);
    assertEquals(data.stale, null);
    assertEquals(data.feed_fresh, null);
    assertEquals(data.feed_stale, null);
    assertEquals(data.errors.length, 1);
    assertEquals(data.errors[0].reason, "revert");
    assert(String(data.errors[0].error).includes("MissingQuote"));
    const failed = data.directions.find((d: any) => d.error !== null);
    assertEquals(failed.error.reason, "revert");
    assert(String(failed.error.error).includes("MissingQuote"));
  }, handlers);
});

Deno.test("mcp: get_oracle falls back to latestRoundData for feed timestamp", async () => {
  const handlers = fixture_handlers();
  handlers.delete(
    `${addr(FEED).toLowerCase()}:getCumulative()`,
  );
  await with_client(async (client) => {
    const data = await call_tool(client, "get_oracle", { pool: "P000" });
    const feed = data.directions[0].feed;
    assertEquals(feed.address, addr(FEED));
    assert(feed.updated_at !== null);
    assertEquals(feed.reason, null);
  }, handlers);
});

Deno.test("mcp: get_oracle reports an unavailable feed timestamp with a reason", async () => {
  const handlers = fixture_handlers();
  handlers.delete(
    `${addr(FEED).toLowerCase()}:getCumulative()`,
  );
  handlers.delete(
    `${addr(FEED).toLowerCase()}:latestRoundData()`,
  );
  await with_client(async (client) => {
    const data = await call_tool(client, "get_oracle", { pool: "P000" });
    const feed = data.directions[0].feed;
    assertEquals(feed.address, addr(FEED));
    assertEquals(feed.updated_at, null);
    assertEquals(feed.reason, "timestamp_unavailable");
    assertEquals(data.directions[0].feed_fresh, null);
    assertEquals(data.directions[0].feed_stale, null);
    assertEquals(data.feed_fresh, null);
    assertEquals(data.feed_stale, null);
  }, handlers);
});

Deno.test("mcp: get_oracle keeps quote results when the feed quote reverts", async () => {
  const handlers = fixture_handlers();
  handlers.delete(
    `${addr(FEED).toLowerCase()}:getQuotes(uint256)`,
  );
  await with_client(async (client) => {
    const data = await call_tool(client, "get_oracle", { pool: "P000" });
    const forward = data.directions[0];
    assertEquals(forward.quote.value, "2.0");
    assertEquals(forward.feed.bid, null);
    assertEquals(forward.feed.ask, null);
    assert(forward.feed.quote_reason !== null);
    assertEquals(forward.oracle_vs_feed_pct, null);
    assertEquals(data.partial, false);
    assertEquals(data.errors.length, 0);
  }, handlers);
});

Deno.test("mcp: get_oracle rejects a mismatched pool and oracle", async () => {
  await with_client(async (client) => {
    const matching = await call_tool(client, "get_oracle", {
      pool: "P000",
      oracle: "T000",
    });
    assertEquals(matching.pool.name, "P000");
    assertEquals(matching.oracle.name, "T000");

    const conflict = await client.callTool({
      name: "get_oracle",
      arguments: { pool: "P000", oracle: "T999" },
    });
    assertEquals(conflict.isError, true);
    const structured = conflict.structuredContent as Record<string, any>;
    assertEquals(structured.reason, "invalid_argument");
    assert(String(structured.message).includes("T999"));
    assert(String(structured.message).includes("P000"));
    assert(String(structured.message).includes("T000"));
  });
});

Deno.test("mcp: get_oracle validates selector and token pairing in schema", async () => {
  await with_client(async (client) => {
    const { tools } = await client.listTools();
    const tool = tools.find((item) => item.name === "get_oracle");
    const schema = tool?.inputSchema as Record<string, any>;
    assertEquals(schema.anyOf, [
      { required: ["pool"] },
      { required: ["oracle"] },
    ]);
    assertEquals(schema.dependencies, {
      source: ["target"],
      target: ["source"],
    });
    for (
      const args of [
        {},
        { source: "APOW" },
        { target: "XPOW" },
      ]
    ) {
      const result = await client.callTool({
        name: "get_oracle",
        arguments: args,
      });
      assert(result.isError, JSON.stringify(args));
      const text = (result.content as Array<{ text?: string }>)
        .map((item) => item.text ?? "")
        .join(" ");
      assert(
        text.includes("Input validation error"),
        `${JSON.stringify(args)}: ${text}`,
      );
    }
    const pair_error = await client.callTool({
      name: "get_oracle",
      arguments: { pool: "P000", source: "APOW" },
    });
    assert(pair_error.isError);
    const pair_text = (pair_error.content as Array<{ text?: string }>)
      .map((item) => item.text ?? "")
      .join(" ");
    assert(pair_text.includes("pass both `source` and `target`"));
  });
});

Deno.test("mcp: get_oracle separates contract predicates from feed age", async () => {
  const handlers = fixture_handlers();
  handlers.set(
    `${addr(ORACLE).toLowerCase()}:fresh(address,address)`,
    () => [false],
  );
  handlers.set(
    `${addr(ORACLE).toLowerCase()}:stale(address,address)`,
    (args) => [
      ethers.getAddress(String(args[0])) === addr(TOKEN_A) &&
      ethers.getAddress(String(args[1])) === addr(TOKEN_B),
    ],
  );
  handlers.set(
    `${addr(FEED).toLowerCase()}:getCumulative()`,
    () => [1n, BigInt(Math.floor(Date.now() / 1000) - 26_758)],
  );
  await with_client(async (client) => {
    const data = await call_tool(client, "get_oracle", { pool: "P000" });
    assertEquals(data.fresh, false);
    assertEquals(data.stale, true);
    assertEquals(data.feed_fresh, false);
    assertEquals(data.feed_stale, true);
    assertEquals(data.partial, false);
    const forward = data.directions.find((d: any) =>
      d.source.symbol === "APOW" && d.target.symbol === "XPOW"
    );
    const reverse = data.directions.find((d: any) =>
      d.source.symbol === "XPOW" && d.target.symbol === "APOW"
    );
    assertEquals(forward.fresh, false);
    assertEquals(forward.stale, true);
    assertEquals(reverse.fresh, false);
    assertEquals(reverse.stale, false);
    assert(forward.feed.age_seconds > data.oracle.limit_s);
    assert(reverse.feed.age_seconds > data.oracle.limit_s);
    assertEquals(forward.feed_fresh, false);
    assertEquals(forward.feed_stale, true);
    assertEquals(reverse.feed_fresh, false);
    assertEquals(reverse.feed_stale, true);
  }, handlers);
});

Deno.test("mcp: get_oracle aggregates all-stale contract directions", async () => {
  const handlers = fixture_handlers();
  handlers.set(
    `${addr(ORACLE).toLowerCase()}:fresh(address,address)`,
    () => [false],
  );
  handlers.set(
    `${addr(ORACLE).toLowerCase()}:stale(address,address)`,
    () => [true],
  );
  await with_client(async (client) => {
    const data = await call_tool(client, "get_oracle", { pool: "P000" });
    assertEquals(data.fresh, false);
    assertEquals(data.stale, true);
    assertEquals(data.feed_fresh, true);
    assertEquals(data.feed_stale, false);
    for (const direction of data.directions) {
      assertEquals(direction.fresh, false);
      assertEquals(direction.stale, true);
      assertEquals(direction.feed_fresh, true);
      assertEquals(direction.feed_stale, false);
    }
  }, handlers);
});

Deno.test("mcp: get_oracle describes freshness semantics", async () => {
  await with_client(async (client) => {
    const { tools } = await client.listTools();
    const tool = tools.find((item) => item.name === "get_oracle");
    const description = String(tool?.description ?? "");
    assert(description.includes("independent oracle contract predicates"));
    assert(description.includes("fresh=false with stale=false"));
    assert(description.includes("feed_fresh"));
    assert(description.includes("diagnostic only"));
  });
});
