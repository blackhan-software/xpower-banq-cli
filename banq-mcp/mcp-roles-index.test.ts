import { assert, assertEquals } from "@std/assert";
import { ethers } from "ethers";

import { acma_abi } from "../contract/abi/abis.ts";
import { context } from "./mcp-context.ts";
import { RoleIndex } from "./mcp-roles-index.ts";
import { list_roles } from "../banq-mcp-cmd/list-roles.ts";
import type { AcmaCacheData } from "../contract/acma/acma-types.ts";
import {
  ACMA,
  addr,
  CHAIN_ID,
  fixture_handlers,
  fixture_registry,
  FixtureProvider,
  RUN,
  USER,
} from "../test/mcp/fixture.ts";

async function wait_for(
  check: () => boolean,
  timeout_ms = 3_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout_ms) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`condition not met within ${timeout_ms}ms`);
}

class MutableProvider extends FixtureProvider {
  height: number;
  logs: ethers.Log[] = [];
  fail_logs = false;

  constructor(height = 100) {
    super(fixture_handlers(), height);
    this.height = height;
  }

  override getBlockNumber(): Promise<number> {
    return Promise.resolve(this.height);
  }

  override getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    if (this.fail_logs) return Promise.reject(new Error("boom"));
    const from = Number(filter?.fromBlock ?? 0);
    const to = Number(filter?.toBlock ?? this.height);
    return Promise.resolve(
      this.logs.filter((log) =>
        log.blockNumber >= from && log.blockNumber <= to
      ),
    );
  }
}

class RangeLimitedProvider extends MutableProvider {
  readonly limit: number;
  rejected = 0;
  max_success_range = 0;
  max_request_range = 0;

  constructor(height = 1000, limit = 100) {
    super(height);
    this.height = height;
    this.limit = limit;
  }

  override getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    if (this.fail_logs) return Promise.reject(new Error("boom"));
    const from = Number(filter?.fromBlock ?? 0);
    const to = Number(filter?.toBlock ?? this.height);
    const range = to - from + 1;
    this.max_request_range = Math.max(this.max_request_range, range);
    if (range > this.limit) {
      this.rejected += 1;
      return Promise.reject(
        new Error(
          `could not coalesce error (error={ "code": -32602, "message": "block range too large: total block range in this request exceeds the maximum of ${this.limit} blocks" })`,
        ),
      );
    }
    this.max_success_range = Math.max(this.max_success_range, range);
    return super.getLogs(filter);
  }
}

class DelayedRangeLimitedProvider extends RangeLimitedProvider {
  override async getLogs(
    filter?: ethers.Filter,
  ): Promise<ethers.Log[]> {
    await new Promise((resolve) => setTimeout(resolve, 15));
    return super.getLogs(filter);
  }
}

Deno.test("mcp roles index: query returns indexing without waiting", async () => {
  const ctx = context({
    network: "testnet",
    chain_id: CHAIN_ID,
    run: RUN,
    provider: new FixtureProvider(fixture_handlers()),
    registry: () => Promise.resolve(fixture_registry()),
    timeout_ms: 1_000,
  });
  // Deliberately do not start the background index.
  const out = await list_roles(ctx, {});
  const data = out.structured as Record<string, unknown>;
  assertEquals(data.status, "indexing");
  assertEquals(data.reason, "indexing");
  assertEquals(data.roles, null);
  assertEquals(data.targets, null);
  ctx.destroy();
});

Deno.test("mcp roles index: resumes from a cache without a CLI run", async () => {
  const cache: AcmaCacheData = {
    chainId: CHAIN_ID,
    acma: addr(ACMA),
    fromBlock: 0,
    toBlock: 100,
    events: [
      {
        block: 10,
        logIndex: 0,
        txHash: `0x${"aa".repeat(32)}`,
        kind: "labeled",
        roleId: "5",
        label: "CACHED_ROLE",
      },
    ],
  };
  const index = new RoleIndex({
    provider: new FixtureProvider(fixture_handlers(), 100),
    chain_id: CHAIN_ID,
    run: RUN,
    registry: () => Promise.resolve(fixture_registry()),
    chunk_blocks: 100,
    refresh_ms: 60_000,
    cache_loader: () => cache,
    logger: () => {},
  });
  index.start();
  await wait_for(() => index.snapshot().status === "ready");
  const snap = index.snapshot();
  assertEquals(snap.state?.roles.get(5n)?.label, "CACHED_ROLE");
  assertEquals(snap.events_count, 1);
  assertEquals(snap.partial, false);
  index.stop();
});

Deno.test("mcp roles index: adapts chunk size to RPC log range limit", async () => {
  const provider = new RangeLimitedProvider(1000, 100);
  const index = new RoleIndex({
    provider,
    chain_id: CHAIN_ID,
    run: RUN,
    registry: () => Promise.resolve(fixture_registry()),
    chunk_blocks: 2_000,
    refresh_ms: 10,
    cache_loader: () => null,
    logger: () => {},
  });
  index.start();
  try {
    await wait_for(() => index.snapshot().status === "ready");
    assertEquals(index.snapshot().last_error, null);
    assertEquals(index.snapshot().indexed_to, 1000);
    assertEquals(provider.rejected, 1);
    assert(provider.max_success_range <= 100);

    provider.height = 1100;
    await wait_for(() => index.snapshot().indexed_to === 1100);
    assertEquals(index.snapshot().last_error, null);
    assertEquals(provider.rejected, 1);
    assert(provider.max_success_range <= 100);
  } finally {
    index.stop();
  }
});

Deno.test("mcp roles index: does not shrink when RPC accepts the chunk size", async () => {
  const provider = new RangeLimitedProvider(1000, 5000);
  const index = new RoleIndex({
    provider,
    chain_id: CHAIN_ID,
    run: RUN,
    registry: () => Promise.resolve(fixture_registry()),
    chunk_blocks: 2_000,
    refresh_ms: 60_000,
    cache_loader: () => null,
    logger: () => {},
  });
  index.start();
  try {
    await wait_for(() => index.snapshot().status === "ready");
    assertEquals(provider.rejected, 0);
    assertEquals(provider.max_success_range, 1001);
  } finally {
    index.stop();
  }
});

Deno.test("mcp roles index: publishes partial state while scanning chunks", async () => {
  const provider = new DelayedRangeLimitedProvider(1000, 100);
  const index = new RoleIndex({
    provider,
    chain_id: CHAIN_ID,
    run: RUN,
    registry: () => Promise.resolve(fixture_registry()),
    chunk_blocks: 2_000,
    refresh_ms: 60_000,
    cache_loader: () => null,
    logger: () => {},
  });
  index.start();
  try {
    await wait_for(() => {
      const snap = index.snapshot();
      return snap.state !== null && snap.indexed_to !== null &&
        snap.indexed_to < 1000;
    });
    const snap = index.snapshot();
    assertEquals(snap.status, "partial");
    assertEquals(snap.partial, true);
    assert(snap.state !== null);
    await wait_for(() => index.snapshot().status === "ready");
    assertEquals(index.snapshot().indexed_to, 1000);
  } finally {
    index.stop();
  }
});

Deno.test("mcp roles index: refreshes in background and preserves last good snapshot on failure", async () => {
  const provider = new MutableProvider(100);
  const index = new RoleIndex({
    provider,
    chain_id: CHAIN_ID,
    run: RUN,
    registry: () => Promise.resolve(fixture_registry()),
    chunk_blocks: 100,
    refresh_ms: 10,
    cache_loader: () => null,
    logger: () => {},
  });
  index.start();
  await wait_for(() => index.snapshot().status === "ready");
  assertEquals(index.snapshot().events_count, 0);

  const iface = new ethers.Interface(acma_abi(RUN));
  const encoded = iface.encodeEventLog(iface.getEvent("RoleGranted")!, [
    5n,
    addr(USER),
    0,
    0,
    true,
  ]);
  provider.logs = [{
    address: addr(ACMA),
    blockNumber: 105,
    blockHash: `0x${"bb".repeat(32)}`,
    transactionHash: `0x${"cc".repeat(32)}`,
    transactionIndex: 0,
    removed: false,
    topics: encoded.topics,
    data: encoded.data,
    index: 0,
  } as unknown as ethers.Log];
  provider.height = 110;
  await wait_for(() => index.snapshot().events_count === 1);
  assertEquals(
    index.snapshot().state?.roles.get(5n)?.members.has(BigInt(addr(USER))),
    true,
  );

  provider.fail_logs = true;
  provider.height = 120;
  await wait_for(() => index.snapshot().stale === true);
  assertEquals(index.snapshot().events_count, 1);
  assert(index.snapshot().last_error !== null);
  index.stop();
});

class CountingDelayedProvider extends DelayedRangeLimitedProvider {
  calls = 0;
  override async getLogs(
    filter?: ethers.Filter,
  ): Promise<ethers.Log[]> {
    this.calls++;
    return await super.getLogs(filter);
  }
}

Deno.test("mcp roles index: pause blocks startup until resume", async () => {
  const provider = new CountingDelayedProvider(1000, 100);
  const index = new RoleIndex({
    provider,
    chain_id: CHAIN_ID,
    run: RUN,
    registry: () => Promise.resolve(fixture_registry()),
    chunk_blocks: 100,
    refresh_ms: 60_000,
    cache_loader: () => null,
    logger: () => {},
  });
  index.pause();
  index.start();
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    assertEquals(provider.calls, 0);
    assertEquals(index.snapshot().status, "indexing");
    index.resume();
    await wait_for(() => index.snapshot().status === "ready");
    assert(provider.calls > 0);
  } finally {
    index.stop();
  }
});

Deno.test("mcp roles index: pause mid-scan resumes and completes", async () => {
  const provider = new CountingDelayedProvider(1000, 100);
  const index = new RoleIndex({
    provider,
    chain_id: CHAIN_ID,
    run: RUN,
    registry: () => Promise.resolve(fixture_registry()),
    chunk_blocks: 100,
    refresh_ms: 60_000,
    cache_loader: () => null,
    logger: () => {},
  });
  index.start();
  try {
    await wait_for(() => {
      const snap = index.snapshot();
      return snap.indexed_to !== null && snap.indexed_to < 1000;
    });
    index.pause();
    const calls = provider.calls;
    await wait_for(() => provider.calls === calls);
    const paused_at = index.snapshot().indexed_to;
    await new Promise((resolve) => setTimeout(resolve, 40));
    assertEquals(provider.calls, calls);
    assertEquals(index.snapshot().indexed_to, paused_at);
    assert(index.snapshot().status !== "ready");
    index.resume();
    await wait_for(() => index.snapshot().status === "ready");
    assertEquals(index.snapshot().indexed_to, 1000);
  } finally {
    index.stop();
  }
});
