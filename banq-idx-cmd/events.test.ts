import { assertEquals, assertRejects } from "@std/assert";
import { ethers } from "ethers";

import { ArgumentError } from "../arg/types.ts";
import { pool_abi } from "../contract/abi/abis.ts";
import type { Config } from "../cfg/types.ts";
import {
  addr,
  fixture_registry,
  POOL,
  RUN,
  TOKEN_A,
  TOKEN_B,
  USER,
  WAD,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";
import { event_log, EventTestProvider } from "../test/mcp/event-provider.ts";
import { parse } from "./args.ts";
import { idx_context } from "./context.ts";
import { events } from "./events.ts";

const IFACE = new ethers.Interface(pool_abi(RUN));

function config(): Config {
  return {
    provider: { urls: ["https://rpc.example"] },
    contract_run: RUN,
    contracts: {
      caps: {},
      pool_caps: {},
      pools: { P000: { [RUN]: addr(POOL) } },
    },
  };
}

function supply(provider: EventTestProvider, block: number) {
  return event_log({
    address: addr(POOL),
    interface: IFACE,
    event: "Supply",
    args: [addr(USER), addr(TOKEN_A), 5n * WAD, 2n * WAD, 1n],
    block,
    block_hash: provider.block_hash(block),
  });
}

function provider_with_supplies(): EventTestProvider {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 10), supply(provider, 190)];
  return provider;
}

function ctx_for(provider: EventTestProvider) {
  return idx_context({
    network: "testnet",
    run: RUN,
    config: config(),
    provider,
    cache_root: Deno.makeTempDirSync(),
    registry: () => Promise.resolve(fixture_registry()),
  });
}

Deno.test("idx events: scans range and reports enriched events + scan metadata", async () => {
  const provider = provider_with_supplies();
  const ctx = ctx_for(provider);
  try {
    const sentinel = `${ctx.cache_root}/sentinel.json`;
    Deno.writeTextFileSync(sentinel, "do-not-touch");
    const listing_before = [...Deno.readDirSync(ctx.cache_root)]
      .map((entry) => entry.name)
      .sort();
    const result = await events(
      ctx,
      parse([
        "events",
        "--pool",
        "P000",
        "--type",
        "pool.supply",
        "--from-block",
        "0",
        "--to-block",
        "200",
        "--limit",
        "10",
      ]),
    );
    const data = result.data as {
      query: { types: string[]; order: string; from_block: number };
      range: { defaulted: boolean; anchor_block: number };
      events: { block: { number: number }; type: string }[];
      page: { returned: number; has_more: boolean };
      scan: { complete: boolean; chunks: number };
    };
    assertEquals(data.query.types, ["pool.supply"]);
    assertEquals(data.query.order, "desc");
    assertEquals(data.query.from_block, 0);
    assertEquals(data.range.anchor_block, 200);
    assertEquals(data.range.defaulted, false);
    assertEquals(data.events.map((event) => event.block.number), [190, 10]);
    assertEquals(data.events.map((event) => event.type), [
      "pool.supply",
      "pool.supply",
    ]);
    assertEquals(data.page.returned, 2);
    assertEquals(data.page.has_more, false);
    assertEquals(data.scan.complete, true);
    assertEquals(data.scan.chunks >= 1, true);
    assertEquals(result.text.includes("block 190 pool.supply"), true);
    assertEquals(Deno.readTextFileSync(sentinel), "do-not-touch");
    assertEquals(
      [...Deno.readDirSync(ctx.cache_root)]
        .map((entry) => entry.name)
        .sort(),
      listing_before,
    );
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

Deno.test("idx events: honors --max-blocks and --timeout", async () => {
  const provider = provider_with_supplies();
  const ctx = ctx_for(provider);
  try {
    const result = await events(
      ctx,
      parse([
        "events",
        "--pool",
        "P000",
        "--type",
        "pool.supply",
        "--from-block",
        "0",
        "--to-block",
        "200",
        "--max-blocks",
        "50",
        "--timeout",
        "5000",
        "--limit",
        "10",
      ]),
    );
    const data = result.data as {
      events: { block: { number: number } }[];
      scan: {
        complete: boolean;
        stopped_by: string;
        chunks: number;
        scanned_from_block: number | null;
        scanned_to_block: number | null;
      };
    };
    assertEquals(data.events.map((event) => event.block.number), [190]);
    assertEquals(data.scan.complete, false);
    assertEquals(data.scan.stopped_by, "budget");
    assertEquals(data.scan.chunks, 1);
    assertEquals(data.scan.scanned_from_block, 151);
    assertEquals(data.scan.scanned_to_block, 200);
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

Deno.test("idx events: limit reports incomplete page without cursor", async () => {
  const provider = provider_with_supplies();
  const ctx = ctx_for(provider);
  try {
    const result = await events(
      ctx,
      parse([
        "events",
        "--pool",
        "P000",
        "--type",
        "pool.supply",
        "--from-block",
        "0",
        "--to-block",
        "200",
        "--order",
        "asc",
        "--limit",
        "1",
      ]),
    );
    const data = result.data as {
      events: { block: { number: number } }[];
      page: { has_more: boolean };
      scan: { complete: boolean };
    };
    assertEquals(data.events.map((event) => event.block.number), [10]);
    assertEquals(data.page.has_more, true);
    assertEquals(data.scan.complete, false);
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

Deno.test("idx events: rejects invalid type, user, token and limit", async () => {
  const provider = provider_with_supplies();
  const ctx = ctx_for(provider);
  try {
    await assertRejects(
      () =>
        events(
          ctx,
          parse([
            "events",
            "--type",
            "pool.nope",
            "--from-block",
            "0",
            "--to-block",
            "200",
          ]),
        ),
      ArgumentError,
      "invalid event type",
    );
    await assertRejects(
      () =>
        events(
          ctx,
          parse([
            "events",
            "--user",
            "nope",
            "--from-block",
            "0",
            "--to-block",
            "200",
          ]),
        ),
      ArgumentError,
      "invalid user address",
    );
    await assertRejects(
      () =>
        events(
          ctx,
          parse([
            "events",
            "--token",
            "NOPE",
            "--from-block",
            "0",
            "--to-block",
            "200",
          ]),
        ),
      ArgumentError,
      "unknown token",
    );
    await assertRejects(
      () =>
        events(
          ctx,
          parse([
            "events",
            "--type",
            "pool.supply",
            "--from-block",
            "0",
            "--to-block",
            "200",
            "--limit",
            "101",
          ]),
        ),
      ArgumentError,
      "invalid limit",
    );
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

const WRAPPER_IFACE = new ethers.Interface([
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

Deno.test("idx events: wrapper token filter uses market token, amounts use asset", async () => {
  const provider = new EventTestProvider();
  provider.logs = [
    event_log({
      address: addr(WRAPPER_A),
      interface: WRAPPER_IFACE,
      event: "Deposit",
      args: [addr(USER), addr(USER), 5n * WAD, 7n * WAD],
      block: 100,
      block_hash: provider.block_hash(100),
    }),
    event_log({
      address: addr(WRAPPER_A),
      interface: WRAPPER_IFACE,
      event: "Withdraw",
      args: [addr(USER), addr(USER), addr(USER), 3n * WAD, 4n * WAD],
      block: 110,
      block_hash: provider.block_hash(110),
    }),
    event_log({
      address: addr(WRAPPER_A),
      interface: WRAPPER_IFACE,
      event: "Transfer",
      args: [addr(USER), addr(TOKEN_A), 2n * WAD],
      block: 120,
      block_hash: provider.block_hash(120),
    }),
  ];
  const wrapper_manifest = {
    address: addr(WRAPPER_A),
    run: RUN,
    family: "wrapper" as const,
    market_token: addr(TOKEN_A),
    asset: addr(TOKEN_B),
  };
  const ctx = idx_context({
    network: "testnet",
    run: RUN,
    config: {
      ...config(),
      events: { contracts: [wrapper_manifest] },
    },
    provider,
    cache_root: Deno.makeTempDirSync(),
    registry: () => Promise.resolve(fixture_registry()),
  });
  try {
    const result = await events(
      ctx,
      parse([
        "events",
        "--type",
        "wrapper.deposit,wrapper.withdraw,wrapper.transfer",
        "--token",
        "APOW",
        "--from-block",
        "0",
        "--to-block",
        "200",
        "--order",
        "asc",
      ]),
    );
    const data = result.data as {
      events: {
        type: string;
        token: { symbol: string };
        amounts: Record<string, { token: { symbol: string } }>;
      }[];
    };
    assertEquals(data.events.map((event) => event.type), [
      "wrapper.deposit",
      "wrapper.withdraw",
      "wrapper.transfer",
    ]);
    for (const event of data.events) {
      assertEquals(event.token.symbol, "APOW");
    }
    assertEquals(data.events[0].amounts.assets.token.symbol, "XPOW");
    assertEquals(data.events[0].amounts.shares.token.symbol, "wsAPOW:XPOW");
    assertEquals(data.events[1].amounts.assets.token.symbol, "XPOW");
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});
