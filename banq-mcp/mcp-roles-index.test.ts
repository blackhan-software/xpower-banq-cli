import { assert, assertEquals } from "@std/assert";
import { ethers } from "ethers";

import { acma_abi } from "../contract/abi/abis.ts";
import { load_cache, save_cache } from "../banq-idx/acma/acma-cache.ts";
import { context } from "./mcp-context.ts";
import { RoleIndex } from "../banq-idx/acma/roles-index.ts";
import { list_roles } from "../banq-mcp-cmd/list-roles.ts";
import type { AcmaCacheData } from "../banq-idx/acma/acma-types.ts";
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
import { wait_for as wait_until } from "../test/wait-for.ts";
import { event_log, EventTestProvider } from "../test/mcp/event-provider.ts";

function wait_for(check: () => boolean, timeout_ms = 3_000) {
  return wait_until(check, timeout_ms, 10);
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

class FlakyDeployProvider extends MutableProvider {
  fail_deploy_until: number;
  deploy_calls = 0;

  constructor(height = 100, fail_deploy_until = 0) {
    super(height);
    this.fail_deploy_until = fail_deploy_until;
  }

  override getCode(
    address: string,
    blockTag?: ethers.BlockTag,
  ): Promise<string> {
    if (address.toLowerCase() === addr(ACMA).toLowerCase()) {
      this.deploy_calls++;
      if (this.deploy_calls <= this.fail_deploy_until) {
        return Promise.reject(new Error("service unavailable"));
      }
    }
    return super.getCode(address, blockTag);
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
  const data = out as Record<string, unknown>;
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

function role_label_log(
  block: number,
  role_id: bigint,
  label: string,
): ethers.Log {
  return event_log({
    address: addr(ACMA),
    interface: new ethers.Interface(acma_abi(RUN)),
    event: "RoleLabel",
    args: [role_id, label],
    block,
  });
}

Deno.test("mcp roles index: loads real disk cache and catches up without writing", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const acma = addr(ACMA);
    save_cache(CHAIN_ID, acma, 0, 100, [{
      block: 10,
      logIndex: 0,
      txHash: `0x${"aa".repeat(32)}`,
      kind: "labeled",
      roleId: 5n,
      label: "CACHED_ROLE",
    }], root);
    const file = `${root}/${CHAIN_ID}-${acma}.json`;
    const before = Deno.readTextFileSync(file);
    const provider = new EventTestProvider(fixture_handlers(), 150);
    provider.logs = [role_label_log(120, 6n, "RPC_ROLE")];
    const index = new RoleIndex({
      provider,
      chain_id: CHAIN_ID,
      run: RUN,
      registry: () => Promise.resolve(fixture_registry()),
      chunk_blocks: 100,
      refresh_ms: 60_000,
      cache_loader: (chain_id, acma_address) =>
        load_cache(chain_id, acma_address, root),
      logger: () => {},
    });
    index.start();
    try {
      await wait_for(() => index.snapshot().status === "ready");
      const snap = index.snapshot();
      assertEquals(snap.from_block, 0);
      assertEquals(snap.indexed_to, 150);
      assertEquals(snap.state?.roles.get(5n)?.label, "CACHED_ROLE");
      assertEquals(snap.state?.roles.get(6n)?.label, "RPC_ROLE");
      assertEquals(provider.log_ranges, [{ from: 101, to: 150 }]);
      assertEquals(Deno.readTextFileSync(file), before);
      assertEquals(
        [...Deno.readDirSync(root)].map((entry) => entry.name),
        [`${CHAIN_ID}-${acma}.json`],
      );
    } finally {
      index.stop();
    }
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("mcp roles index: corrupt disk cache falls back to RPC without rewriting", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const acma = addr(ACMA);
    const file = `${root}/${CHAIN_ID}-${acma}.json`;
    Deno.writeTextFileSync(file, "{not json");
    const provider = new EventTestProvider(fixture_handlers(), 30);
    provider.logs = [role_label_log(10, 7n, "RPC_ROLE")];
    const index = new RoleIndex({
      provider,
      chain_id: CHAIN_ID,
      run: RUN,
      registry: () => Promise.resolve(fixture_registry()),
      chunk_blocks: 100,
      refresh_ms: 60_000,
      cache_loader: (chain_id, acma_address) =>
        load_cache(chain_id, acma_address, root),
      logger: () => {},
    });
    index.start();
    try {
      await wait_for(() => index.snapshot().status === "ready");
      const snap = index.snapshot();
      assertEquals(snap.indexed_to, 30);
      assertEquals(snap.state?.roles.get(7n)?.label, "RPC_ROLE");
      assertEquals(Deno.readTextFileSync(file), "{not json");
      assertEquals(
        [...Deno.readDirSync(root)].map((entry) => entry.name),
        [`${CHAIN_ID}-${acma}.json`],
      );
    } finally {
      index.stop();
    }
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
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

Deno.test("mcp roles index: deploy lookup failure backs off and recovers", async () => {
  const provider = new FlakyDeployProvider(100, 2);
  const logs: string[] = [];
  const index = new RoleIndex({
    provider,
    chain_id: CHAIN_ID,
    run: RUN,
    registry: () => Promise.resolve(fixture_registry()),
    chunk_blocks: 100,
    refresh_ms: 60_000,
    deploy_retry_ms: 5,
    cache_loader: () => null,
    logger: (message) => logs.push(message),
  });
  index.start();
  try {
    await wait_for(() => index.snapshot().last_error !== null);
    const failed = index.snapshot();
    assertEquals(failed.status, "partial");
    assertEquals(failed.partial, true);
    assertEquals(failed.deploy_block, null);
    assertEquals(failed.last_error?.reason, "rpc_unavailable");
    assert(failed.last_error?.message.includes("service unavailable"));
    assert(failed.last_error?.at);

    await wait_for(() => index.snapshot().status === "ready", 3_000);
    const ready = index.snapshot();
    assertEquals(ready.status, "ready");
    assertEquals(ready.partial, false);
    assertEquals(ready.deploy_block, 0);
    assertEquals(ready.last_error, null);
    assert(provider.deploy_calls >= 3);
    assert(logs.some((line) => line.includes("retrying in 5ms")));
    assert(logs.some((line) => line.includes("retrying in 10ms")));
  } finally {
    index.stop();
  }
});

type ListRolesData = {
  status: string;
  partial: boolean;
  reason?: string;
  truncated: boolean;
  roles: unknown[] | null;
  limits: {
    roles: number;
    members: number;
    targets: number;
    functions: number;
  };
  scan: { deploy_block: number | null; deploy_block_reason?: string };
  last_error: { reason: string; message: string } | null;
};

Deno.test("mcp roles index: list_roles distinguishes deploy unknown and keeps error state", async () => {
  const provider = new FlakyDeployProvider(100, 1_000);
  const ctx = context({
    network: "testnet",
    chain_id: CHAIN_ID,
    run: RUN,
    provider,
    registry: () => Promise.resolve(fixture_registry()),
    timeout_ms: 1_000,
    roles_chunk_blocks: 100,
    roles_refresh_ms: 60_000,
    roles_deploy_retry_ms: 1_000,
  });
  try {
    ctx.roles_index.start();
    await wait_for(() => ctx.roles_index.snapshot().last_error !== null);
    const out = await list_roles(ctx, {});
    const data = out as ListRolesData;
    assertEquals(data.status, "partial");
    assertEquals(data.partial, true);
    assertEquals(data.reason, "deploy_block_unknown");
    assertEquals(data.scan.deploy_block, null);
    assertEquals(data.scan.deploy_block_reason, "deploy_block_unknown");
    assertEquals(data.last_error?.reason, "rpc_unavailable");
    assert(String(data.last_error?.message).includes("service unavailable"));
  } finally {
    ctx.destroy();
  }
});

Deno.test("mcp roles index: list_roles marks capped role output as truncated", async () => {
  const events = Array.from({ length: 300 }, (_, i) => ({
    block: 10 + i,
    logIndex: i,
    txHash: `0x${(i + 1).toString(16).padStart(64, "0")}`,
    kind: "labeled" as const,
    roleId: String(10 + i),
    label: `ROLE_${i}_ROLE`,
  }));
  const cache: AcmaCacheData = {
    chainId: CHAIN_ID,
    acma: addr(ACMA),
    fromBlock: 0,
    toBlock: 100,
    events,
  };
  const ctx = context({
    network: "testnet",
    chain_id: CHAIN_ID,
    run: RUN,
    provider: new FixtureProvider(fixture_handlers(), 100),
    registry: () => Promise.resolve(fixture_registry()),
    timeout_ms: 1_000,
    roles_cache_loader: () => cache,
  });
  try {
    ctx.roles_index.start();
    await wait_for(() => ctx.roles_index.snapshot().status === "ready");
    const out = await list_roles(ctx, {});
    const data = out as ListRolesData;
    assertEquals(data.status, "ready");
    assertEquals(data.partial, false);
    assertEquals(data.truncated, true);
    assertEquals(data.roles?.length, 256);
    assertEquals(data.limits, {
      roles: 256,
      members: 256,
      targets: 256,
      functions: 256,
    });
  } finally {
    ctx.destroy();
  }
});
