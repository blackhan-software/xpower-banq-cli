import { assert, assertEquals } from "@std/assert";
import type { ethers } from "ethers";

import { context } from "./mcp-context.ts";
import { discover_holder_targets, HolderIndex } from "./mcp-holders-index.ts";
import {
  addr,
  B_POS_A,
  B_POS_B,
  CHAIN_ID,
  fixture_handlers,
  fixture_registry,
  FixtureProvider,
  type Reply,
  RUN,
  S_POS_A,
  S_POS_B,
  WAD,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";
import {
  HolderTestProvider,
  transfer_log,
} from "../test/mcp/holder-provider.ts";

const HOLDER_A = addr(0x5001n);
const HOLDER_B = addr(0x5002n);
const HOLDER_C = addr(0x5003n);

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

Deno.test("mcp holders index: scans transfer logs and publishes ready holders", async () => {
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
      value: 400n * WAD,
      block: 30,
    }),
    transfer_log({
      address: addr(S_POS_A),
      from: HOLDER_B,
      value: 100n * WAD,
      block: 40,
    }),
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_C,
      value: 100n * WAD,
      block: 90,
    }),
  ];
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 60_000,
    idle_ms: 60_000,
    now: () => 1_000,
  });
  try {
    const initial = index.request(addr(S_POS_A));
    assertEquals(initial.status, "indexing");
    assertEquals(initial.holders, null);
    assertEquals(initial.partial, true);
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    const ready = index.snapshot(addr(S_POS_A));
    assertEquals(ready.partial, false);
    assertEquals(ready.stale, false);
    assertEquals(ready.deploy_block, 10);
    assertEquals(ready.from_block, 10);
    assertEquals(ready.indexed_to, 100);
    assertEquals(ready.head_block, 100);
    assertEquals(ready.holder_count, 3);
    assertEquals(ready.total_supplied, (1_000n * WAD).toString());
    assertEquals(ready.last_error, null);
    assertEquals(ready.holders?.map((h) => h.address), [
      HOLDER_A,
      HOLDER_B,
      HOLDER_C,
    ]);
    assertEquals(ready.holders?.map((h) => h.quantity), [
      600n * WAD,
      300n * WAD,
      100n * WAD,
    ]);
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: refresh replaces overlap logs after a reorg", async () => {
  const handlers = fixture_handlers();
  handlers.set(`${addr(S_POS_A).toLowerCase()}:totalSupply()`, () => [
    100n * WAD,
  ]);
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 100n * WAD,
      block: 95,
    }),
  ];
  let now = 1_000;
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 180_000,
    idle_ms: 600_000,
    now: () => now,
  });
  try {
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    assertEquals(index.snapshot(addr(S_POS_A)).holders?.[0].address, HOLDER_A);

    // Reorg replaces the mint at block 95 with one at block 96.
    provider.logs = [
      transfer_log({
        address: addr(S_POS_A),
        to: HOLDER_B,
        value: 100n * WAD,
        block: 96,
      }),
    ];
    now += 180_000;
    index.request(addr(S_POS_A));
    await wait_for(() => {
      const snap = index.snapshot(addr(S_POS_A));
      return snap.status === "ready" && !snap.stale &&
        snap.holders?.length === 1 &&
        snap.holders[0].address === HOLDER_B;
    });
    const snap = index.snapshot(addr(S_POS_A));
    assertEquals(snap.holders, [{
      address: HOLDER_B,
      quantity: 100n * WAD,
    }]);
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: shrinks chunk ranges after an RPC range limit", async () => {
  const handlers = fixture_handlers();
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.max_range = 20;
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 1_000n * WAD,
      block: 50,
    }),
  ];
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    chunk_blocks: 2_000,
    refresh_ms: 60_000,
    idle_ms: 60_000,
    now: () => 1_000,
  });
  try {
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    const snap = index.snapshot(addr(S_POS_A));
    assertEquals(snap.holders?.length, 1);
    assertEquals(snap.holders?.[0].address, HOLDER_A);
    assert(provider.get_log_calls > 1);
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: failures retry and stale refresh keeps last good snapshot", async () => {
  const handlers = fixture_handlers();
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.fail_logs = true;
  let now = 1_000;
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 60_000,
    idle_ms: 120_000,
    now: () => now,
  });
  try {
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "error");
    const failed = index.snapshot(addr(S_POS_A));
    assertEquals(failed.holders, null);
    assertEquals(failed.partial, true);
    assert(failed.last_error !== null);

    provider.fail_logs = false;
    provider.logs = [
      transfer_log({
        address: addr(S_POS_A),
        to: HOLDER_A,
        value: 1_000n * WAD,
        block: 20,
      }),
    ];
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    assertEquals(index.snapshot(addr(S_POS_A)).holders?.length, 1);

    provider.fail_logs = true;
    now += 60_000;
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).stale);
    const stale = index.snapshot(addr(S_POS_A));
    assertEquals(stale.status, "ready");
    assertEquals(stale.partial, true);
    assertEquals(stale.holders?.length, 1);
    assert(stale.last_error !== null);

    provider.fail_logs = false;
    now += 60_000;
    index.request(addr(S_POS_A));
    await wait_for(() => {
      const snap = index.snapshot(addr(S_POS_A));
      return !snap.stale && snap.last_error === null;
    });
    assertEquals(
      index.snapshot(addr(S_POS_A)).holders?.[0].address,
      HOLDER_A,
    );
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: total supply mismatch halts until next request", async () => {
  const handlers = fixture_handlers();
  let supply = 200n * WAD;
  handlers.set(`${addr(S_POS_A).toLowerCase()}:totalSupply()`, () => [supply]);
  const provider = new HolderTestProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 100n * WAD,
      block: 20,
    }),
  ];
  let now = 1_000;
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 60_000,
    idle_ms: 120_000,
    now: () => now,
  });
  try {
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "error");
    const mismatch = index.snapshot(addr(S_POS_A));
    assertEquals(mismatch.holders, null);
    assertEquals(mismatch.last_error?.reason, "supply_mismatch");
    assertEquals(mismatch.total_supplied, supply.toString());

    const calls_before = provider.block_calls;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assertEquals(provider.block_calls, calls_before);

    supply = 100n * WAD;
    now += 1_000;
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    const ready = index.snapshot(addr(S_POS_A));
    assertEquals(ready.holders?.length, 1);
    assertEquals(ready.holders?.[0].address, HOLDER_A);
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: idle workers stop and stop() clears state", async () => {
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
  let now = 1_000;
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 10,
    idle_ms: 0,
    now: () => now,
  });
  try {
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    const blocks_after_ready = provider.block_calls;
    await new Promise((resolve) => setTimeout(resolve, 40));
    assertEquals(provider.block_calls, blocks_after_ready);

    now += 20;
    index.request(addr(S_POS_A));
    await wait_for(() => provider.block_calls > blocks_after_ready);

    index.stop();
    assertEquals(index.snapshot(addr(S_POS_A)).status, "idle");
  } finally {
    index.stop();
  }
});

class SlowHolderProvider extends HolderTestProvider {
  active = 0;
  max_active = 0;

  override async getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    this.active++;
    this.max_active = Math.max(this.max_active, this.active);
    try {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return await super.getLogs(filter);
    } finally {
      this.active--;
    }
  }
}

Deno.test("mcp holders index: discovers configured position and wrapper targets", async () => {
  const ctx = context({
    network: "testnet",
    chain_id: CHAIN_ID,
    run: RUN,
    provider: new FixtureProvider(fixture_handlers()),
    registry: () => Promise.resolve(fixture_registry()),
    timeout_ms: 1_000,
  });
  try {
    const targets = await discover_holder_targets(ctx);
    assertEquals(
      [...targets].sort(),
      [
        addr(S_POS_A),
        addr(B_POS_A),
        addr(S_POS_B),
        addr(B_POS_B),
        addr(WRAPPER_A),
      ].sort(),
    );
  } finally {
    ctx.destroy();
  }
});

Deno.test("mcp holders index: start prewarms discovered targets in background", async () => {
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
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 60_000,
    idle_ms: 0,
    now: () => 1_000,
  });
  try {
    index.start(() => Promise.resolve([addr(S_POS_A)]));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    assertEquals(index.snapshot(addr(S_POS_A)).holders?.length, 1);
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: prewarm respects background concurrency", async () => {
  const handlers = fixture_handlers();
  const provider = new SlowHolderProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 1_000n * WAD,
      block: 20,
    }),
    transfer_log({
      address: addr(B_POS_A),
      to: HOLDER_B,
      value: 500n * WAD,
      block: 20,
    }),
  ];
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 60_000,
    idle_ms: 60_000,
    max_concurrency: 2,
    background_concurrency: 1,
    now: () => 1_000,
  });
  try {
    index.start(() => Promise.resolve([addr(S_POS_A), addr(B_POS_A)]));
    await wait_for(() =>
      index.snapshot(addr(S_POS_A)).status === "ready" &&
      index.snapshot(addr(B_POS_A)).status === "ready"
    );
    assert(provider.max_active <= 1);
    assertEquals(index.snapshot(addr(S_POS_A)).holders?.length, 1);
    assertEquals(index.snapshot(addr(B_POS_A)).holders?.length, 1);
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: evicts the oldest target at max_targets", () => {
  const handler_map = fixture_handlers();
  const provider = new HolderTestProvider(handler_map, 100, 10);
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    max_targets: 1,
    refresh_ms: 60_000,
    idle_ms: 60_000,
    now: () => 1_000,
  });
  try {
    const first = index.request(addr(S_POS_A));
    assertEquals(first.status, "indexing");
    const second = index.request(addr(0x6001n));
    assertEquals(second.status, "indexing");
    assertEquals(index.snapshot(addr(S_POS_A)).status, "idle");
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: pause blocks background prewarm until resume", async () => {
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
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 60_000,
    idle_ms: 0,
    now: () => 1_000,
  });
  try {
    index.pause();
    index.start(() => Promise.resolve([addr(S_POS_A)]));
    await new Promise((resolve) => setTimeout(resolve, 25));
    assertEquals(provider.block_calls, 0);
    assertEquals(provider.get_log_calls, 0);
    index.resume();
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    assertEquals(index.snapshot(addr(S_POS_A)).holders?.length, 1);
  } finally {
    index.stop();
  }
});

Deno.test("mcp holders index: pause mid-scan resumes from cursor", async () => {
  const handlers = fixture_handlers();
  const provider = new SlowHolderProvider(handlers, 100, 10);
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
      value: 400n * WAD,
      block: 90,
    }),
  ];
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    chunk_blocks: 10,
    refresh_ms: 60_000,
    idle_ms: 0,
    now: () => 1_000,
  });
  try {
    index.start(() => Promise.resolve([addr(S_POS_A)]));
    await wait_for(() => provider.get_log_calls >= 1);
    index.pause();
    await wait_for(() => provider.active === 0);
    const calls = provider.get_log_calls;
    await new Promise((resolve) => setTimeout(resolve, 25));
    assertEquals(provider.get_log_calls, calls);
    assert(index.snapshot(addr(S_POS_A)).status !== "ready");
    index.resume();
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    assertEquals(index.snapshot(addr(S_POS_A)).holders?.map((h) => h.address), [
      HOLDER_A,
      HOLDER_B,
    ]);
  } finally {
    index.stop();
  }
});

class GatedDeployProvider extends HolderTestProvider {
  readonly hit: Promise<void>;
  readonly release: () => void;
  readonly #gate: Promise<void>;
  readonly #mark_hit: () => void;
  #first = true;

  constructor(
    handlers = fixture_handlers(),
    head = 100,
    deploy_block = 10,
  ) {
    super(handlers, head, deploy_block);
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
    if (this.#first) {
      this.#first = false;
      this.#mark_hit();
      await this.#gate;
    }
    return await super.getCode(address, blockTag);
  }
}

Deno.test("mcp holders index: publishes deploy and scanning phases", async () => {
  const handlers = fixture_handlers();
  const provider = new GatedDeployProvider(handlers, 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 1_000n * WAD,
      block: 20,
    }),
  ];
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 60_000,
    idle_ms: 60_000,
    now: () => 1_000,
  });
  try {
    const initial = index.request(addr(S_POS_A));
    assertEquals(initial.status, "indexing");
    assertEquals(initial.phase, "queued");
    await provider.hit;
    await wait_for(() =>
      index.snapshot(addr(S_POS_A)).phase === "resolving_deploy"
    );
    const resolving = index.snapshot(addr(S_POS_A));
    assertEquals(resolving.status, "indexing");
    assertEquals(resolving.head_block, 100);
    assertEquals(resolving.from_block, null);
    assertEquals(resolving.deploy_block, null);
    assertEquals(resolving.indexed_to, null);
    assertEquals(resolving.holders, null);
    assertEquals(resolving.partial, true);

    provider.release();
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    const ready = index.snapshot(addr(S_POS_A));
    assertEquals(ready.phase, "ready");
    assertEquals(ready.from_block, 10);
    assertEquals(ready.deploy_block, 10);
    assertEquals(ready.indexed_to, 100);
    assertEquals(ready.holders?.length, 1);
  } finally {
    provider.release();
    index.stop();
  }
});

class BlockingSecondLogProvider extends HolderTestProvider {
  block_from_call: number;
  calls = 0;
  readonly release: () => void;
  readonly #gate: Promise<void>;

  constructor(
    handlers = fixture_handlers(),
    head = 100,
    deploy_block = 10,
    block_from_call = 2,
  ) {
    super(handlers, head, deploy_block);
    this.block_from_call = block_from_call;
    let release = () => {};
    this.#gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.release = release;
  }

  override async getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    this.calls++;
    if (this.calls >= this.block_from_call) await this.#gate;
    return await super.getLogs(filter);
  }

  unblock(): void {
    this.block_from_call = Number.MAX_SAFE_INTEGER;
    this.release();
  }
}

Deno.test("mcp holders index: warm-up timeout is observable and resumes from cursor", async () => {
  const handlers = fixture_handlers();
  const provider = new BlockingSecondLogProvider(handlers, 100, 10, 2);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 1_000n * WAD,
      block: 20,
    }),
  ];
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    chunk_blocks: 10,
    warmup_ms: 60,
    refresh_ms: 60_000,
    idle_ms: 60_000,
    now: () => 1_000,
  });
  try {
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "error");
    const timed_out = index.snapshot(addr(S_POS_A));
    assertEquals(timed_out.phase, "error");
    assertEquals(timed_out.last_error?.reason, "timeout");
    assert(
      timed_out.last_error?.message.includes("warm-up exceeded") &&
        timed_out.last_error.message.includes("retry"),
    );
    assertEquals(timed_out.holders, null);
    assertEquals(timed_out.deploy_block, 10);
    assertEquals(timed_out.head_block, 100);
    assertEquals(timed_out.indexed_to, 19);
    assertEquals(timed_out.partial, true);

    provider.unblock();
    index.request(addr(S_POS_A));
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    const ready = index.snapshot(addr(S_POS_A));
    assertEquals(ready.phase, "ready");
    assertEquals(ready.indexed_to, 100);
    assertEquals(ready.holders?.map((h) => h.address), [HOLDER_A]);
  } finally {
    provider.unblock();
    index.stop();
  }
});

class GatedAddressLogProvider extends HolderTestProvider {
  readonly hit: Promise<void>;
  readonly release: () => void;
  readonly #gate: Promise<void>;
  readonly #address: string;
  readonly #mark_hit: () => void;
  #first = true;

  constructor(
    handlers: Map<string, Reply>,
    head: number,
    deploy_block: number,
    gated_address: string,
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

  override async getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    const address = filter?.address ? String(filter.address).toLowerCase() : "";
    if (this.#first && address === this.#address) {
      this.#first = false;
      this.#mark_hit();
      await this.#gate;
    }
    return await super.getLogs(filter);
  }
}

Deno.test("mcp holders index: interactive request preempts busy prewarm without duplicate work", async () => {
  const handlers = fixture_handlers();
  const provider = new GatedAddressLogProvider(
    handlers,
    100,
    10,
    addr(S_POS_A),
  );
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: HOLDER_A,
      value: 1_000n * WAD,
      block: 20,
    }),
    transfer_log({
      address: addr(B_POS_A),
      to: HOLDER_B,
      value: 500n * WAD,
      block: 20,
    }),
  ];
  const index = new HolderIndex({
    provider,
    chain_id: CHAIN_ID,
    refresh_ms: 60_000,
    idle_ms: 60_000,
    max_concurrency: 2,
    background_concurrency: 1,
    now: () => 1_000,
  });
  try {
    index.start(() => Promise.resolve([addr(S_POS_A), addr(B_POS_A)]));
    await provider.hit;
    const calls_before = provider.block_calls;

    const same = index.request(addr(S_POS_A));
    assertEquals(same.status, "indexing");
    assertEquals(provider.block_calls, calls_before);

    const requested = index.request(addr(B_POS_A));
    assertEquals(requested.status, "indexing");
    await wait_for(() => index.snapshot(addr(B_POS_A)).status === "ready");
    assertEquals(index.snapshot(addr(B_POS_A)).holders?.length, 1);
    assertEquals(index.snapshot(addr(S_POS_A)).status, "indexing");

    provider.release();
    await wait_for(() => index.snapshot(addr(S_POS_A)).status === "ready");
    assertEquals(index.snapshot(addr(S_POS_A)).holders?.length, 1);
  } finally {
    provider.release();
    index.stop();
  }
});
