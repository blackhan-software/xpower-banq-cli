// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "@std/assert";
import { ethers } from "ethers";

import { pool_abi, vault_abi } from "../contract/abi/abis.ts";
import { call_tool, with_client } from "../test/mcp/client.ts";
import {
  EVENT_BASE_TIME,
  event_log,
  EventTestProvider,
} from "../test/mcp/event-provider.ts";
import {
  addr,
  POOL,
  TOKEN_A,
  TOKEN_B,
  USER,
  VAULT_A,
  WAD,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";

const IFACE = new ethers.Interface(pool_abi("v11c"));
const VAULT_IFACE = new ethers.Interface(vault_abi("v11c"));
const WRAPPER_IFACE = new ethers.Interface([
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

function supply(provider: EventTestProvider, block: number, index = 0) {
  return event_log({
    address: addr(POOL),
    interface: IFACE,
    event: "Supply",
    args: [addr(USER), addr(TOKEN_A), 5n * WAD, 2n * WAD, 1n],
    block,
    index,
    block_hash: provider.block_hash(block),
  });
}

Deno.test("mcp get_events: defaults to the last seven days newest first", async () => {
  const provider = new EventTestProvider();
  provider.logs = [
    supply(provider, 10),
    supply(provider, 190),
    supply(provider, 195),
  ];
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
      });
      assertEquals(data.page.returned, 2);
      assertEquals(data.events.map((e: any) => e.block.number), [195, 190]);
      assertEquals(data.query.range_defaulted, true);
      assertEquals(data.range.defaulted, true);
      assertEquals(data.page.next_cursor, null);
      assertEquals(data.scan.complete, true);
      const event = data.events[0];
      assertEquals(event.type, "pool.supply");
      assertEquals(event.participants.user, addr(USER));
      assertEquals(event.token.symbol, "APOW");
      assertEquals(event.amounts.assets.value, "5.0");
      assertEquals(event.amounts.amount.value, "2.0");
      assertEquals(
        event.block.time,
        new Date(provider.block_time(195) * 1000).toISOString(),
      );
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: default query echoes and filters by configured run", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 190)];
  await with_client(
    async (client, ctx) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
      });
      assertEquals(ctx.run, "v12a");
      assertEquals(data.query.run, ctx.run);
      assertEquals(data.events.map((e: any) => e.block.number), [190]);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: default run filter excludes other runs", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 190)];
  await with_client(
    async (client) => {
      const result = await client.callTool({
        name: "get_events",
        arguments: { types: ["pool.supply"] },
      });
      assert(result.isError);
      assertEquals((result.structuredContent as any).reason, "not_found");
    },
    undefined,
    {
      provider,
      event_contracts: [{
        address: addr(POOL),
        run: "v11b",
        family: "pool",
        pool: "P000",
      }],
    },
  );
});

Deno.test("mcp get_events: explicit run filter is honored", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 190)];
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        run: "v11b",
      });
      assertEquals(data.query.run, "v11b");
      assertEquals(data.events.map((e: any) => e.block.number), [190]);
    },
    undefined,
    {
      provider,
      event_contracts: [{
        address: addr(POOL),
        run: "v11b",
        family: "pool",
        pool: "P000",
      }],
    },
  );
});

Deno.test("mcp get_events: cursor continuation preserves configured run filter", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 190), supply(provider, 195)];
  await with_client(
    async (client, ctx) => {
      const first = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        limit: 1,
      });
      assertEquals(first.query.run, ctx.run);
      assert(first.page.next_cursor !== null);
      const second = await call_tool(client, "get_events", {
        cursor: first.page.next_cursor,
      });
      assertEquals(second.query.run, ctx.run);
      assertEquals(second.events.map((e: any) => e.block.number), [190]);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: repeated default queries reuse the resolved range", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 50), supply(provider, 60)];
  await with_client(
    async (client) => {
      const first = await call_tool(client, "get_events", {
        types: ["pool.supply"],
      });
      const first_calls = provider.block_calls;
      assert(first_calls > 1);
      const second = await call_tool(client, "get_events", {
        types: ["pool.supply"],
      });
      assertEquals(second.range.from_block, first.range.from_block);
      assertEquals(second.range.to_block, first.range.to_block);
      assert(
        provider.block_calls - first_calls <= 2,
        `second default query read ${
          provider.block_calls - first_calls
        } blocks instead of reusing cached range`,
      );
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: repeated explicit queries reuse cached finalized chunks", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 20), supply(provider, 40)];
  await with_client(
    async (client) => {
      const args = {
        types: ["pool.supply"],
        from_block: 10,
        to_block: 50,
        limit: 100,
      };
      const first = await call_tool(client, "get_events", args);
      assertEquals(
        first.events.map((e: any) => e.block.number),
        [40, 20],
      );
      const calls = provider.get_log_calls;
      assert(calls > 0);
      const second = await call_tool(client, "get_events", args);
      assertEquals(provider.get_log_calls, calls);
      assertEquals(
        second.events.map((e: any) => e.block.number),
        [40, 20],
      );
      assertEquals(second.scan.complete, true);
    },
    undefined,
    { provider },
  );
});

class SlowBlockProvider extends EventTestProvider {
  readonly delay_ms: number;

  constructor(delay_ms: number) {
    super();
    this.delay_ms = delay_ms;
  }

  override async getBlock(
    blockTag: ethers.BlockTag,
  ): Promise<ethers.Block | null> {
    await new Promise((resolve) => setTimeout(resolve, this.delay_ms));
    return await super.getBlock(blockTag);
  }
}

Deno.test("mcp get_events: default range timeout is structured and retryable", async () => {
  const provider = new SlowBlockProvider(100);
  await with_client(
    async (client) => {
      const result = await client.callTool({
        name: "get_events",
        arguments: { types: ["pool.supply"] },
      });
      assert(result.isError);
      const structured = result.structuredContent as any;
      assertEquals(structured.reason, "timeout");
      assert(structured.message.includes("default event range resolution"));
      assert(structured.message.includes("retry"));
      assert(!structured.message.includes("pass from_block/to_block"));
    },
    undefined,
    {
      provider,
      events_range_resolution_ms: 10,
      events_block_retry_attempts: 1,
    },
  );
});

Deno.test("mcp get_events: delayed block reads complete within range budget", async () => {
  const provider = new SlowBlockProvider(10);
  provider.logs = [supply(provider, 190), supply(provider, 195)];
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
      });
      assertEquals(data.events.map((e: any) => e.block.number), [195, 190]);
    },
    undefined,
    {
      provider,
      events_range_resolution_ms: 2_000,
      events_block_retry_attempts: 1,
    },
  );
});

Deno.test("mcp get_events: explicit lower bound reaches older history", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 10), supply(provider, 190)];
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from_block: 0,
      });
      assertEquals(data.query.range_defaulted, false);
      assertEquals(data.events.map((e: any) => e.block.number), [190, 10]);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: ascending pages continue in order", async () => {
  const provider = new EventTestProvider();
  provider.logs = [
    supply(provider, 10),
    supply(provider, 20),
    supply(provider, 30),
  ];
  await with_client(
    async (client) => {
      const first = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from_block: 0,
        to_block: 190,
        order: "asc",
        limit: 2,
      });
      assertEquals(first.query.order, "asc");
      assertEquals(first.events.map((e: any) => e.block.number), [10, 20]);
      assert(first.page.next_cursor !== null);
      const second = await call_tool(client, "get_events", {
        cursor: first.page.next_cursor,
      });
      assertEquals(second.query.order, "asc");
      assertEquals(second.events.map((e: any) => e.block.number), [30]);
      assertEquals(second.page.next_cursor, null);
      assertEquals(second.scan.complete, true);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: cursor pages and an empty budget stop is not complete", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 190), supply(provider, 195)];
  await with_client(
    async (client) => {
      const first = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        limit: 10,
      });
      assert(first.page.next_cursor !== null);
      assertEquals(first.scan.complete, false);
      const seen: number[] = [];
      let page = first;
      for (let i = 0; i < 100 && page.page.next_cursor !== null; i++) {
        seen.push(...page.events.map((e: any) => e.block.number));
        page = await call_tool(client, "get_events", {
          cursor: page.page.next_cursor,
        });
      }
      seen.push(...page.events.map((e: any) => e.block.number));
      assertEquals(seen, [195, 190]);
      assertEquals(page.scan.complete, true);
    },
    undefined,
    { provider, events_max_blocks: 5 },
  );
});

Deno.test("mcp get_events: adaptive chunk size persists across cursor pages", async () => {
  const provider = new EventTestProvider();
  await with_client(
    async (client) => {
      const first = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        limit: 10,
      });
      assert(first.page.next_cursor !== null);
      assert(provider.log_ranges.length >= 2);
      const before = provider.log_ranges.length;
      await call_tool(client, "get_events", {
        cursor: first.page.next_cursor,
      });
      assert(provider.log_ranges.length > before);
      const range = provider.log_ranges[before];
      const width = range.to - range.from + 1;
      assert(width > 10, `second page started at width ${width}`);
    },
    undefined,
    {
      provider,
      events_max_blocks: 20,
      events_chunk_blocks: 10,
      events_chunk_blocks_max: 40,
    },
  );
});

Deno.test("mcp get_events: user and token filters narrow results", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply(provider, 190, 0), supply(provider, 191, 1)];
  const other = addr(0x7777n);
  provider.logs.push(
    event_log({
      address: addr(POOL),
      interface: IFACE,
      event: "Supply",
      args: [other, addr(TOKEN_A), WAD, WAD, 1n],
      block: 192,
      index: 2,
      block_hash: provider.block_hash(192),
    }),
  );
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        user: addr(USER),
        token: "APOW",
      });
      assertEquals(data.events.map((e: any) => e.block.number), [191, 190]);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: half-open timestamps resolve to block bounds", async () => {
  const provider = new EventTestProvider();
  provider.logs = [
    supply(provider, 190),
    supply(provider, 191),
    supply(provider, 192),
  ];
  const from = new Date(provider.block_time(190) * 1000).toISOString();
  const to = new Date(provider.block_time(192) * 1000).toISOString();
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from,
        to,
      });
      assertEquals(data.range.from_block, 190);
      assertEquals(data.range.to_block, 191);
      assertEquals(data.events.map((e: any) => e.block.number), [191, 190]);
      assertEquals(data.query.range_defaulted, false);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: vault amounts use asset and share decimals", async () => {
  const provider = new EventTestProvider();
  provider.logs = [
    event_log({
      address: addr(VAULT_A),
      interface: VAULT_IFACE,
      event: "Deposit",
      args: [addr(USER), addr(USER), 5n * WAD, 7n * 10n ** 27n],
      block: 195,
      block_hash: provider.block_hash(195),
    }),
  ];
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["vault.deposit"],
        token: "APOW",
      });
      assertEquals(data.events.length, 1);
      const event = data.events[0];
      assertEquals(event.type, "vault.deposit");
      assertEquals(event.token.symbol, "APOW");
      assertEquals(event.amounts.assets.value, "5.0");
      assertEquals(event.amounts.shares.value, "7.0");
      assertEquals(event.amounts.shares.token.decimals, 27);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: wrapper token filter uses market token, amounts use asset", async () => {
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
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["wrapper.deposit", "wrapper.withdraw", "wrapper.transfer"],
        token: "APOW",
        from_block: 0,
        to_block: 200,
        order: "asc",
      });
      assertEquals(data.events.map((e: any) => e.type), [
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
    },
    undefined,
    {
      provider,
      event_contracts: [{
        address: addr(WRAPPER_A),
        run: "v12a",
        family: "wrapper",
        market_token: addr(TOKEN_A),
        asset: addr(TOKEN_B),
      }],
    },
  );
});

Deno.test("mcp get_events: cursor is exclusive and a reorg invalidates it", async () => {
  class ReorgProvider extends EventTestProvider {
    reorged = false;
    override block_hash(number: number): string {
      if (this.reorged && number === this.head) {
        return `0x${"ff".repeat(32)}`;
      }
      return super.block_hash(number);
    }
  }
  const provider = new ReorgProvider();
  provider.logs = [supply(provider, 190), supply(provider, 195)];
  await with_client(
    async (client) => {
      const first = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        limit: 1,
      });
      assert(first.page.next_cursor);
      const mixed = await client.callTool({
        name: "get_events",
        arguments: { cursor: first.page.next_cursor, limit: 5 },
      });
      assert(mixed.isError);
      assertEquals(
        (mixed.structuredContent as any).reason,
        "invalid_argument",
      );
      provider.reorged = true;
      const stale = await client.callTool({
        name: "get_events",
        arguments: { cursor: first.page.next_cursor },
      });
      assert(stale.isError);
      assertEquals((stale.structuredContent as any).reason, "reorged");
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp: list_event_types describes the catalogue", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "list_event_types");
    assert(data.events.some((e: any) => e.type === "pool.supply"));
    assert(data.events.some((e: any) => e.type === "wrapper.withdraw"));
  });
});

Deno.test("mcp get_events: schema rejects invalid argument types", async () => {
  await with_client(async (client) => {
    const schema_cases: Record<string, unknown>[] = [
      { pool: "XX" },
      { user: "0x123" },
      { limit: 0 },
      { limit: 101 },
      { order: "up" },
      { run: "v9" },
      { types: ["pool.nope"] },
      { from: "not-a-timestamp" },
      { from_block: -1 },
    ];
    for (const args of schema_cases) {
      const result = await client.callTool({
        name: "get_events",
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
  });
});

Deno.test("mcp get_events: semantic errors return structured reasons", async () => {
  await with_client(async (client) => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ types: [] }, "invalid_argument"],
      [{ token: "NOPE" }, "invalid_argument"],
      [{ cursor: "nope" }, "invalid_cursor"],
    ];
    for (const [args, reason] of cases) {
      const result = await client.callTool({
        name: "get_events",
        arguments: args,
      });
      assert(result.isError, JSON.stringify(args));
      assertEquals(
        (result.structuredContent as any)?.reason,
        reason,
        JSON.stringify(args),
      );
    }
  });
});

Deno.test("mcp get_events: advertises strict input schema", async () => {
  await with_client(async (client) => {
    const { tools } = await client.listTools();
    const tool = tools.find((item) => item.name === "get_events");
    assert(tool?.inputSchema);
    const properties = tool.inputSchema.properties as Record<
      string,
      Record<string, unknown>
    >;
    assertEquals(properties.pool.pattern, "^[Pp]\\d{3}$");
    assertEquals(
      (properties.order as { enum?: string[] }).enum,
      ["asc", "desc"],
    );
    assertEquals(
      (properties.run as { enum?: string[] }).enum,
      ["v11b", "v11c", "v12a"],
    );
    assertEquals(properties.limit.minimum, 1);
    assertEquals(properties.limit.maximum, 100);
  });
});

class NullOnceBlockProvider extends EventTestProvider {
  nulled = new Set<number>();
  attempts = 0;

  override getBlock(
    blockTag: ethers.BlockTag,
  ): Promise<ethers.Block | null> {
    this.attempts++;
    const value = Number(blockTag);
    if (
      Number.isInteger(value) && value >= 0 && value <= this.head &&
      !this.nulled.has(value)
    ) {
      this.nulled.add(value);
      return Promise.resolve(null);
    }
    return super.getBlock(blockTag);
  }
}

Deno.test("mcp get_events: transient null blocks retry and cache timestamps", async () => {
  const provider = new NullOnceBlockProvider();
  provider.logs = [supply(provider, 20), supply(provider, 21)];
  const from = new Date(provider.block_time(20) * 1000).toISOString();
  const to = new Date(provider.block_time(22) * 1000).toISOString();
  await with_client(
    async (client) => {
      const first = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from,
        to,
      });
      assertEquals(first.events.map((e: any) => e.block.number), [21, 20]);
      assert(provider.nulled.size > 0);
      const first_attempts = provider.attempts;
      const second = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from,
        to,
      });
      assertEquals(second.events.map((e: any) => e.block.number), [21, 20]);
      assert(
        provider.attempts - first_attempts < first_attempts,
        "second timestamp resolution should reuse cached blocks",
      );
    },
    undefined,
    { provider, events_block_retry_ms: 1 },
  );
});

class GatedLogProvider extends EventTestProvider {
  started: () => void;
  release: Promise<void>;

  constructor(started: () => void, release: Promise<void>) {
    super();
    this.started = started;
    this.release = release;
  }

  override async getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    const raw = filter?.address;
    const addresses = raw === undefined
      ? []
      : (Array.isArray(raw) ? raw : [raw]).map((item) =>
        String(item).toLowerCase()
      );
    if (addresses.includes(addr(POOL).toLowerCase())) {
      this.started();
      await this.release;
    }
    return await super.getLogs(filter);
  }
}

Deno.test("mcp get_events: pauses background indexes and resumes on success and error", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => release = resolve);
  let started!: () => void;
  const hit = new Promise<void>((resolve) => started = resolve);
  const provider = new GatedLogProvider(started, gate);
  provider.logs = [supply(provider, 190)];
  await with_client(
    async (client, ctx) => {
      const pending = call_tool(client, "get_events", {
        types: ["pool.supply"],
      });
      pending.catch(() => {});
      await hit;
      assert(ctx.holders_index.paused, "holders index not paused");
      assert(ctx.roles_index.paused, "roles index not paused");
      release();
      const data = await pending;
      assertEquals(data.events.map((e: any) => e.block.number), [190]);
      assert(!ctx.holders_index.paused);
      assert(!ctx.roles_index.paused);

      const failed = await client.callTool({
        name: "get_events",
        arguments: { pool: "P999" },
      });
      assert(failed.isError);
      assert(!ctx.holders_index.paused);
      assert(!ctx.roles_index.paused);
    },
    undefined,
    { provider },
  );
});

class TipMissingProvider extends EventTestProvider {
  override getBlock(
    blockTag: ethers.BlockTag,
  ): Promise<ethers.Block | null> {
    if (Number(blockTag) === this.head) return Promise.resolve(null);
    return super.getBlock(blockTag);
  }
}

Deno.test("mcp get_events: falls back from an unavailable head block", async () => {
  const provider = new TipMissingProvider();
  provider.logs = [supply(provider, 195)];
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
      });
      assertEquals(data.range.to_block, 199);
      assertEquals(data.range.anchor_block, 199);
      assertEquals(data.events.map((e: any) => e.block.number), [195]);
    },
    undefined,
    { provider, events_block_retry_ms: 1, events_block_retry_attempts: 2 },
  );
});

class CountingCallProvider extends EventTestProvider {
  contract_calls = 0;
  selector_counts = new Map<string, number>();

  override async call(tx: ethers.TransactionRequest): Promise<string> {
    this.contract_calls++;
    const selector = String(tx.data ?? "").slice(0, 10);
    this.selector_counts.set(
      selector,
      (this.selector_counts.get(selector) ?? 0) + 1,
    );
    return await super.call(tx);
  }
}

Deno.test("mcp get_events: child discovery caches pool tokens and families", async () => {
  const provider = new CountingCallProvider();
  await with_client(
    async (client) => {
      const args = {
        types: ["vault.deposit"],
        pool: "P000",
        run: "v12a",
        from_block: 0,
        to_block: 190,
      };
      await call_tool(client, "get_events", args);
      const after_first = provider.contract_calls;
      assert(after_first > 0);
      await call_tool(client, "get_events", args);
      assertEquals(provider.contract_calls, after_first);

      await call_tool(client, "get_events", {
        types: ["position.transfer"],
        pool: "P000",
        run: "v12a",
        from_block: 0,
        to_block: 190,
      });
      const tokens_selector = new ethers.Interface(pool_abi("v12a"))
        .getFunction("tokens")!.selector;
      assertEquals(provider.selector_counts.get(tokens_selector), 1);
    },
    undefined,
    { provider },
  );
});

class PrunedHistoryProvider extends EventTestProvider {
  cutoff: number;
  min_requested: number | null = null;

  constructor(cutoff: number) {
    super();
    this.cutoff = cutoff;
  }

  override getBlock(
    blockTag: ethers.BlockTag,
  ): Promise<ethers.Block | null> {
    const value = Number(blockTag);
    if (Number.isInteger(value)) {
      this.min_requested = this.min_requested === null
        ? value
        : Math.min(this.min_requested, value);
      if (value < this.cutoff) return Promise.resolve(null);
    }
    return super.getBlock(blockTag);
  }
}

Deno.test("mcp get_events: recent timestamp resolution avoids pruned history", async () => {
  const provider = new PrunedHistoryProvider(150);
  provider.logs = [supply(provider, 190), supply(provider, 195)];
  const from = new Date(provider.block_time(190) * 1000).toISOString();
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from,
      });
      assertEquals(data.range.from_block, 190);
      assertEquals(data.events.map((e: any) => e.block.number), [195, 190]);
      assert(
        provider.min_requested !== null && provider.min_requested >= 150,
        `probed pruned block ${provider.min_requested}`,
      );
    },
    undefined,
    { provider, events_block_retry_ms: 1, events_block_retry_attempts: 1 },
  );
});

Deno.test("mcp get_events: timestamp older than provider history reports not_found", async () => {
  const provider = new PrunedHistoryProvider(150);
  const from = new Date(provider.block_time(50) * 1000).toISOString();
  await with_client(
    async (client) => {
      const result = await client.callTool({
        name: "get_events",
        arguments: { types: ["pool.supply"], from },
      });
      assert(result.isError);
      assertEquals((result.structuredContent as any).reason, "not_found");
      assert(
        String((result.structuredContent as any).message).includes(
          "unavailable",
        ),
      );
    },
    undefined,
    { provider, events_block_retry_ms: 1, events_block_retry_attempts: 1 },
  );
});

class RealisticHistoryProvider extends EventTestProvider {
  readonly seconds_per_block: number;

  constructor(head: number, seconds_per_block = 2) {
    super(undefined, head);
    this.seconds_per_block = seconds_per_block;
  }

  override block_time(number: number): number {
    return EVENT_BASE_TIME + number * this.seconds_per_block;
  }
}

Deno.test("mcp get_events: old timestamps resolve with bounded block probes", async () => {
  const head = 20_000_000;
  const provider = new RealisticHistoryProvider(head);
  const target_block = head - 15_768_000;
  const from = new Date(provider.block_time(target_block) * 1000).toISOString();
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from,
        limit: 1,
      });
      assertEquals(data.range.from_block, target_block);
      assertEquals(data.range.to_block, head);
      assert(
        provider.block_calls <= 6,
        `old timestamp resolution read ${provider.block_calls} blocks`,
      );
    },
    undefined,
    { provider, events_max_blocks: 1 },
  );
});

class IrregularHistoryProvider extends EventTestProvider {
  override block_time(number: number): number {
    if (number <= 500) return EVENT_BASE_TIME + number * 4;
    return EVENT_BASE_TIME + 2_000 + (number - 500);
  }
}

Deno.test("mcp get_events: old timestamps resolve with irregular block times", async () => {
  const head = 1_000;
  const provider = new IrregularHistoryProvider(undefined, head);
  const target_block = 750;
  const from = new Date(provider.block_time(target_block) * 1000).toISOString();
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from,
        limit: 1,
      });
      assertEquals(data.range.from_block, target_block);
      assertEquals(data.range.to_block, head);
      assert(
        provider.block_calls <= 30,
        `irregular timestamp resolution read ${provider.block_calls} blocks`,
      );
    },
    undefined,
    { provider, events_max_blocks: 1 },
  );
});

class DuplicateTimestampProvider extends EventTestProvider {
  override block_time(number: number): number {
    if (number < 100) return EVENT_BASE_TIME + number * 3_600;
    if (number <= 140) return EVENT_BASE_TIME + 100 * 3_600;
    return EVENT_BASE_TIME + 100 * 3_600 + (number - 140) * 3_600;
  }
}

Deno.test("mcp get_events: timestamp lookup handles duplicate block times", async () => {
  const provider = new DuplicateTimestampProvider();
  const from = new Date(provider.block_time(120) * 1000).toISOString();
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from,
      });
      assertEquals(data.range.from_block, 100);
      assertEquals(data.range.to_block, 200);
    },
    undefined,
    { provider, events_max_blocks: 1 },
  );
});

class MissingMidBlockProvider extends EventTestProvider {
  readonly missing: number;

  constructor(missing: number) {
    super();
    this.missing = missing;
  }

  override getBlock(
    blockTag: ethers.BlockTag,
  ): Promise<ethers.Block | null> {
    if (Number(blockTag) === this.missing) return Promise.resolve(null);
    return super.getBlock(blockTag);
  }
}

Deno.test("mcp get_events: timestamp narrowing wraps provider null blocks", async () => {
  const provider = new MissingMidBlockProvider(190);
  const from = new Date(provider.block_time(190) * 1000).toISOString();
  await with_client(
    async (client) => {
      const result = await client.callTool({
        name: "get_events",
        arguments: { types: ["pool.supply"], from },
      });
      assert(result.isError);
      assertEquals((result.structuredContent as any).reason, "not_found");
      assert(
        String((result.structuredContent as any).message).includes(
          "unavailable",
        ),
      );
    },
    undefined,
    { provider, events_block_retry_ms: 1, events_block_retry_attempts: 1 },
  );
});

Deno.test("mcp get_events: pre-chain timestamps report clear not_found", async () => {
  const provider = new EventTestProvider();
  await with_client(
    async (client) => {
      const result = await client.callTool({
        name: "get_events",
        arguments: {
          types: ["pool.supply"],
          from: "2020-01-01T00:00:00Z",
          to: "2020-01-02T00:00:00Z",
        },
      });
      assert(result.isError);
      assertEquals((result.structuredContent as any).reason, "not_found");
      const message = String((result.structuredContent as any).message);
      assert(
        message.includes("before available chain history"),
        `unexpected message: ${message}`,
      );
      assert(
        provider.block_calls <= 4,
        `pre-chain resolution read ${provider.block_calls} blocks`,
      );
    },
    undefined,
    { provider },
  );
});

class ZeroGenesisTimestampProvider extends EventTestProvider {
  override block_time(number: number): number {
    if (number === 0) return 0;
    return EVENT_BASE_TIME + number * 3_600;
  }
}

Deno.test("mcp get_events: pre-chain timestamps handle zero-timestamp genesis", async () => {
  const provider = new ZeroGenesisTimestampProvider();
  await with_client(
    async (client) => {
      const result = await client.callTool({
        name: "get_events",
        arguments: {
          types: ["pool.supply"],
          from: "2020-01-01T00:00:00Z",
          to: "2020-01-02T00:00:00Z",
        },
      });
      assert(result.isError);
      assertEquals((result.structuredContent as any).reason, "not_found");
      const message = String((result.structuredContent as any).message);
      assert(
        message.includes("before available chain history"),
        `unexpected message: ${message}`,
      );
      assert(
        provider.block_calls <= 6,
        `zero-genesis resolution read ${provider.block_calls} blocks`,
      );
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: pre-chain upper timestamps report clear not_found", async () => {
  const provider = new ZeroGenesisTimestampProvider();
  const first_block_time = new Date(provider.block_time(1) * 1000)
    .toISOString();
  await with_client(
    async (client) => {
      for (const to of ["2020-01-01T00:00:00Z", first_block_time]) {
        const result = await client.callTool({
          name: "get_events",
          arguments: { types: ["pool.supply"], to },
        });
        assert(result.isError, `to=${to}`);
        assertEquals((result.structuredContent as any).reason, "not_found");
        const message = String((result.structuredContent as any).message);
        assert(
          message.includes("before available chain history"),
          `to=${to} unexpected message: ${message}`,
        );
      }
      assert(
        provider.block_calls <= 10,
        `upper-only resolution read ${provider.block_calls} blocks`,
      );
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: upper timestamp just after first block resolves", async () => {
  const provider = new ZeroGenesisTimestampProvider();
  const to = new Date((provider.block_time(1) + 1) * 1000).toISOString();
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        to,
      });
      assertEquals(data.range.from_block, 1);
      assertEquals(data.range.to_block, 1);
      assertEquals(data.range.defaulted, true);
      assertEquals(data.events, []);
      assertEquals(data.scan.complete, true);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: explicit genesis block range remains allowed", async () => {
  const provider = new ZeroGenesisTimestampProvider();
  await with_client(
    async (client) => {
      const data = await call_tool(client, "get_events", {
        types: ["pool.supply"],
        from_block: 0,
        to_block: 0,
      });
      assertEquals(data.range.from_block, 0);
      assertEquals(data.range.to_block, 0);
      assertEquals(data.events, []);
      assertEquals(data.scan.complete, true);
    },
    undefined,
    { provider },
  );
});

Deno.test("mcp get_events: future from timestamps report clear invalid_argument", async () => {
  const provider = new EventTestProvider();
  const from = new Date((provider.block_time(200) + 86_400) * 1000)
    .toISOString();
  await with_client(
    async (client) => {
      const result = await client.callTool({
        name: "get_events",
        arguments: { types: ["pool.supply"], from },
      });
      assert(result.isError);
      assertEquals(
        (result.structuredContent as any).reason,
        "invalid_argument",
      );
      assertEquals(
        (result.structuredContent as any).message,
        "from must not be after the latest block",
      );
    },
    undefined,
    { provider },
  );
});
