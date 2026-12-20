import { assert, assertEquals } from "@std/assert";
import { ethers } from "ethers";

import { pool_abi } from "../../contract/abi/abis.ts";
import { event_log, EventTestProvider } from "../../test/mcp/event-provider.ts";
import { addr, POOL, TOKEN_A, USER } from "../../test/mcp/fixture.ts";
import {
  decode_event_log,
  type DecodedEvent,
  topics_for,
} from "../../contract/events/event-catalogue.ts";
import { ChunkTuner, scan_events, type ScanPosition } from "./scan.ts";

const IFACE = new ethers.Interface(pool_abi("v11c"));
const TOPICS = topics_for(["pool.supply"], "pool", "v11c");

function group(
  accept = (_: DecodedEvent) => true,
  addresses: string[] = [addr(POOL)],
) {
  return {
    key: "pool",
    addresses,
    family: "pool" as const,
    topics: TOPICS,
    decode: (log: ethers.Log) => decode_event_log(log, "pool", "v11c"),
    accept,
  };
}

function supply_log(block: number, user = addr(USER), index = 0): ethers.Log {
  return event_log({
    address: addr(POOL),
    interface: IFACE,
    event: "Supply",
    args: [user, addr(TOKEN_A), 100n, 50n, 1n],
    block,
    index,
    block_hash: new EventTestProvider().block_hash(block),
  });
}

Deno.test("event scan: descending pages do not duplicate or skip", async () => {
  const provider = new EventTestProvider();
  provider.logs = Array.from({ length: 12 }, (_, i) => supply_log(10 + i));
  const seen: number[] = [];
  let position: ScanPosition = { block: 21 };
  for (let pages = 0; pages < 10; pages++) {
    const result = await scan_events({
      provider,
      groups: [group()],
      from_block: 10,
      to_block: 21,
      direction: "desc",
      start: position,
      limit: 3,
      chunk_blocks: 20,
    });
    seen.push(...result.hits.map((hit) => hit.event.block_number));
    if (result.next === null) break;
    position = result.next;
  }
  assertEquals(seen, [21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10]);
});

Deno.test("event scan: ascending pages and a filter", async () => {
  const provider = new EventTestProvider();
  const other = addr(0x9999n);
  provider.logs = [
    supply_log(10),
    supply_log(11, other),
    supply_log(12),
    supply_log(13, other),
  ];
  const only = (event: { participants: Record<string, string> }) =>
    event.participants.user === addr(USER);
  const seen: number[] = [];
  let position: ScanPosition = { block: 10 };
  for (let pages = 0; pages < 5; pages++) {
    const result = await scan_events({
      provider,
      groups: [group(only)],
      from_block: 10,
      to_block: 13,
      direction: "asc",
      start: position,
      limit: 1,
      chunk_blocks: 2,
    });
    seen.push(...result.hits.map((hit) => hit.event.block_number));
    if (result.next === null) break;
    position = result.next;
  }
  assertEquals(seen, [10, 12]);
});

Deno.test("event scan: budget stops with a cursor instead of timing out", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply_log(10), supply_log(20)];
  const first = await scan_events({
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc",
    start: { block: 20 },
    limit: 10,
    chunk_blocks: 5,
    max_blocks: 5,
  });
  assertEquals(first.hits.length, 1);
  assertEquals(first.stopped, "budget");
  assertEquals(first.next, { block: 15 });
  const second = await scan_events({
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc",
    start: first.next!,
    limit: 10,
    chunk_blocks: 5,
    max_blocks: 20,
  });
  assertEquals(second.hits.map((hit) => hit.event.block_number), [10]);
  assertEquals(second.next, null);
});

Deno.test("event scan: shrinks a provider-rejected block range", async () => {
  const provider = new EventTestProvider();
  provider.max_range = 4;
  provider.logs = [supply_log(10), supply_log(20)];
  const result = await scan_events({
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc",
    start: { block: 20 },
    limit: 10,
    chunk_blocks: 50,
  });
  assertEquals(result.hits.map((hit) => hit.event.block_number), [20, 10]);
  assertEquals(result.stopped, "range");
});

Deno.test("event scan: batches getLogs addresses and splits lower limits", async () => {
  const provider = new EventTestProvider();
  provider.max_addresses = 10;
  const addresses = Array.from(
    { length: 25 },
    (_, i) => addr(0x2000n + BigInt(i)),
  );
  provider.logs = addresses.map((address, i) =>
    event_log({
      address,
      interface: IFACE,
      event: "Supply",
      args: [addr(USER), addr(TOKEN_A), BigInt(100 + i), 50n, 1n],
      block: 10 + i,
      block_hash: provider.block_hash(10 + i),
    })
  );
  const result = await scan_events({
    provider,
    groups: [group(undefined, addresses)],
    from_block: 10,
    to_block: 34,
    direction: "desc",
    start: { block: 34 },
    limit: 100,
    chunk_blocks: 50,
  });
  assertEquals(result.hits.length, 25);
  assertEquals(
    result.hits.map((hit) => hit.event.block_number),
    Array.from({ length: 25 }, (_, i) => 34 - i),
  );
  assert(provider.log_address_counts.every((count) => count <= 10));

  const lower = new EventTestProvider();
  lower.max_addresses = 3;
  const lower_addresses = addresses.slice(0, 8);
  lower.logs = lower_addresses.map((address, i) =>
    event_log({
      address,
      interface: IFACE,
      event: "Supply",
      args: [addr(USER), addr(TOKEN_A), BigInt(100 + i), 50n, 1n],
      block: 10 + i,
      block_hash: lower.block_hash(10 + i),
    })
  );
  const split = await scan_events({
    provider: lower,
    groups: [group(undefined, lower_addresses)],
    from_block: 10,
    to_block: 17,
    direction: "desc",
    start: { block: 17 },
    limit: 100,
    chunk_blocks: 50,
  });
  assertEquals(split.hits.length, 8);
  assert(lower.log_address_counts.some((count) => count > 3));
});

class SlowEventProvider extends EventTestProvider {
  delay_ms: number;
  constructor(delay_ms: number) {
    super();
    this.delay_ms = delay_ms;
  }
  override async getLogs(
    filter?: ethers.Filter,
  ): Promise<ethers.Log[]> {
    await new Promise((resolve) => setTimeout(resolve, this.delay_ms));
    return await super.getLogs(filter);
  }
}

Deno.test("event scan: deadline stops an in-flight request and keeps its cursor", async () => {
  const provider = new SlowEventProvider(60);
  provider.logs = [supply_log(20, addr(USER), 4)];
  const started = performance.now();
  const result = await scan_events({
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc",
    start: { block: 20, after_log: 4 },
    limit: 10,
    chunk_blocks: 5,
    deadline_ms: 15,
  });
  const elapsed = performance.now() - started;
  assertEquals(result.stopped, "budget");
  assertEquals(result.hits.length, 0);
  assertEquals(result.next, { block: 20, after_log: 4 });
  assert(elapsed < 200, `deadline race took ${elapsed}ms`);
  await new Promise((resolve) => setTimeout(resolve, 70));
});

Deno.test("event scan: per-request timeout yields an incomplete cursor page", async () => {
  const provider = new SlowEventProvider(60);
  provider.logs = [supply_log(20)];
  const started = performance.now();
  const result = await scan_events({
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc",
    start: { block: 20 },
    limit: 10,
    chunk_blocks: 5,
    deadline_ms: 500,
    request_timeout_ms: 15,
  });
  const elapsed = performance.now() - started;
  assertEquals(result.stopped, "budget");
  assertEquals(result.hits.length, 0);
  assertEquals(result.next, { block: 20 });
  assert(elapsed < 300, `timeout retries took ${elapsed}ms`);
  await new Promise((resolve) => setTimeout(resolve, 70));
});

class ChunkSlowProvider extends EventTestProvider {
  slow_until: number;
  delay_ms: number;
  constructor(slow_until: number, delay_ms: number) {
    super();
    this.slow_until = slow_until;
    this.delay_ms = delay_ms;
  }
  override async getLogs(
    filter?: ethers.Filter,
  ): Promise<ethers.Log[]> {
    const to = filter?.toBlock === undefined
      ? Number.MAX_SAFE_INTEGER
      : Number(filter.toBlock);
    if (to <= this.slow_until) {
      await new Promise((resolve) => setTimeout(resolve, this.delay_ms));
    }
    return await super.getLogs(filter);
  }
}

Deno.test("event scan: timeout keeps earlier hits and resumes at the unfinished chunk", async () => {
  const provider = new ChunkSlowProvider(15, 60);
  provider.logs = [supply_log(19), supply_log(12)];
  const result = await scan_events({
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc",
    start: { block: 20 },
    limit: 10,
    chunk_blocks: 5,
    deadline_ms: 500,
    request_timeout_ms: 15,
  });
  assertEquals(result.hits.map((hit) => hit.event.block_number), [19]);
  assertEquals(result.stopped, "budget");
  assertEquals(result.next, { block: 15 });
  assertEquals(result.scanned_to, 20);
  assertEquals(result.scanned_from, 16);
  await new Promise((resolve) => setTimeout(resolve, 70));
});

Deno.test("event scan: fast chunks grow and persist across scans", async () => {
  const provider = new EventTestProvider();
  const tuner = new ChunkTuner({
    initial_blocks: 10,
    max_blocks: 40,
    target_ms: 1_000,
  });
  const first = await scan_events({
    provider,
    groups: [group()],
    from_block: 1,
    to_block: 100,
    direction: "asc",
    start: { block: 1 },
    limit: 100,
    chunk_tuner: tuner,
  });
  assertEquals(first.stopped, "range");
  assert(tuner.current > 10, `chunk stayed at ${tuner.current}`);
  const widths = provider.log_ranges.map((range) => range.to - range.from + 1);
  assert(widths.some((width) => width > 10), `widths: ${widths.join(",")}`);
  const before = provider.log_ranges.length;
  await scan_events({
    provider,
    groups: [group()],
    from_block: 1,
    to_block: 40,
    direction: "asc",
    start: { block: 1 },
    limit: 100,
    chunk_tuner: tuner,
  });
  const second_width = provider.log_ranges[before].to -
    provider.log_ranges[before].from + 1;
  assertEquals(second_width, Math.min(tuner.current, 40));
});

Deno.test("event scan: timeout shrink persists across scans", async () => {
  const slow = new SlowEventProvider(60);
  const tuner = new ChunkTuner({ initial_blocks: 8 });
  const first = await scan_events({
    provider: slow,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc",
    start: { block: 20 },
    limit: 10,
    deadline_ms: 500,
    request_timeout_ms: 15,
    chunk_tuner: tuner,
  });
  assertEquals(first.stopped, "budget");
  assert(tuner.current < 8, `chunk did not shrink: ${tuner.current}`);
  const learned = tuner.current;
  const fast = new EventTestProvider();
  await scan_events({
    provider: fast,
    groups: [group()],
    from_block: 1,
    to_block: 40,
    direction: "asc",
    start: { block: 1 },
    limit: 100,
    chunk_tuner: tuner,
  });
  const width = fast.log_ranges[0].to - fast.log_ranges[0].from + 1;
  assertEquals(width, learned);
  await new Promise((resolve) => setTimeout(resolve, 70));
});

Deno.test("event scan: tuner caps chunks to the remaining deadline", () => {
  const tuner = new ChunkTuner({
    initial_blocks: 100,
    max_blocks: 200,
    target_ms: 2_000,
  });
  tuner.record_success(100, 1_000, 100, true);
  assertEquals(tuner.ms_per_block, 10);
  assertEquals(tuner.next_width(1_000, 10_000), 100);
  assertEquals(tuner.next_width(1_000, 200), 15);
  assertEquals(tuner.next_width(1_000, 4), 0);
});

Deno.test("event scan: deadline fitting shrinks before the first request", async () => {
  const provider = new EventTestProvider();
  const tuner = new ChunkTuner({
    initial_blocks: 100,
    max_blocks: 200,
    target_ms: 2_000,
  });
  tuner.record_success(100, 1_000, 100, true);
  await scan_events({
    provider,
    groups: [group()],
    from_block: 1,
    to_block: 100,
    direction: "asc",
    start: { block: 1 },
    limit: 100,
    deadline_ms: 200,
    request_timeout_ms: 1_000,
    chunk_tuner: tuner,
  });
  assert(provider.log_ranges.length > 0);
  const first_width = provider.log_ranges[0].to -
    provider.log_ranges[0].from + 1;
  assert(
    first_width <= 15,
    `deadline did not shrink the first request: ${first_width}`,
  );
});

Deno.test("event scan: range limits lower the learned chunk ceiling", async () => {
  const provider = new EventTestProvider();
  provider.max_range = 4;
  const tuner = new ChunkTuner({ initial_blocks: 50, max_blocks: 100 });
  const result = await scan_events({
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc",
    start: { block: 20 },
    limit: 10,
    chunk_tuner: tuner,
  });
  assertEquals(result.hits.length, 0);
  assert(tuner.current <= 4, `chunk ceiling not lowered: ${tuner.current}`);
  assert(
    provider.log_ranges.slice(1).every((range) =>
      range.to - range.from + 1 <= 4
    ),
  );
});
