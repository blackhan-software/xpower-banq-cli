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
import { cache_signature, EventChunkCache } from "./cache.ts";
import { type EventScanGroup, scan_events } from "./scan.ts";

const IFACE = new ethers.Interface(pool_abi("v11c"));
const TOPICS = topics_for(["pool.supply"], "pool", "v11c");

function group(
  accept = (_: DecodedEvent) => true,
  addresses: string[] = [addr(POOL)],
  topics: string[] = TOPICS,
): EventScanGroup {
  return {
    key: "pool",
    addresses,
    family: "pool",
    topics,
    decode: (log: ethers.Log) => decode_event_log(log, "pool", "v11c"),
    accept,
  };
}

function supply_log(block: number, user = addr(USER), index = 0): ethers.Log {
  const provider = new EventTestProvider();
  return event_log({
    address: addr(POOL),
    interface: IFACE,
    event: "Supply",
    args: [user, addr(TOKEN_A), 100n, 50n, 1n],
    block,
    index,
    block_hash: provider.block_hash(block),
  });
}

Deno.test("event cache: signature is canonical across ordering and case", () => {
  const first = cache_signature([
    {
      key: "pool",
      addresses: ["0xABC", "0xdef"],
      topics: ["0x2", "0x1"],
    },
    { key: "vault", addresses: ["0x123"], topics: ["0x3"] },
  ]);
  const second = cache_signature([
    { key: "vault", addresses: ["0x123"], topics: ["0x3"] },
    {
      key: "pool",
      addresses: ["0xdef", "0xabc"],
      topics: ["0x1", "0x2"],
    },
  ]);
  assertEquals(first, second);

  const different = cache_signature([
    { key: "pool", addresses: ["0xabc"], topics: ["0x1"] },
  ]);
  const different_topics = cache_signature([
    { key: "pool", addresses: ["0xabc"], topics: ["0x2"] },
  ]);
  assert(different !== different_topics);
});

Deno.test("event cache: slice lookup, empty coverage and interval merging", () => {
  const cache = new EventChunkCache();
  const log = supply_log(12);
  cache.put("k", 10, 19, [log]);
  assertEquals(
    cache.slice_from("k", 12, "desc", 0, 100)?.logs.map((l) => l.blockNumber),
    [12],
  );
  const asc = cache.slice_from("k", 15, "asc", 0, 100);
  assertEquals(asc?.from, 15);
  assertEquals(asc?.to, 19);
  assertEquals(asc?.logs, []);
  assertEquals(cache.slice_from("k", 9, "desc", 0, 100), null);
  assertEquals(cache.boundary_below("k", 30, 0), 19);
  assertEquals(cache.boundary_below("k", 19, 0), null);
  assertEquals(cache.boundary_above("k", 0, 100), 10);
  assertEquals(cache.boundary_above("k", 10, 100), null);

  cache.put("k", 15, 24, [supply_log(20)]);
  const merged = cache.slice_from("k", 20, "desc", 20, 100);
  assertEquals(merged?.from, 20);
  assertEquals(merged?.to, 20);
  assertEquals(
    merged?.logs.map((l) => Number(l.blockNumber)),
    [20],
  );
  const beyond_old = cache.slice_from("k", 23, "asc", 0, 100);
  assertEquals(beyond_old?.from, 23);
  assertEquals(beyond_old?.to, 24);
  assertEquals(
    cache.slice_from("k", 12, "desc", 12, 100)?.logs.map((l) =>
      Number(l.blockNumber)
    ),
    [12],
  );
});

Deno.test("event cache: bounds evict least-recently-used signatures and clear", () => {
  const cache = new EventChunkCache({ max_blocks: 10, max_logs: 100 });
  cache.put("a", 0, 9, []);
  cache.put("b", 20, 29, []);
  assertEquals(cache.slice_from("a", 5, "asc", 0, 100), null);
  assert(cache.slice_from("b", 25, "asc", 0, 100) !== null);

  cache.put("c", 40, 49, []);
  assertEquals(cache.slice_from("b", 25, "asc", 0, 100), null);
  assert(cache.slice_from("c", 45, "asc", 0, 100) !== null);
  cache.clear();
  assertEquals(cache.slice_from("c", 45, "asc", 0, 100), null);
});

Deno.test("event scan cache: repeated explicit scan issues no log requests", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply_log(12), supply_log(25)];
  const cache = new EventChunkCache();
  const args = {
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 30,
    direction: "desc" as const,
    start: { block: 30 },
    limit: 100,
    chunk_blocks: 10,
    cache,
    cache_max_block: 30,
  };
  const first = await scan_events(args);
  assertEquals(first.hits.map((hit) => hit.event.block_number), [25, 12]);
  assert(provider.get_log_calls > 0);
  const calls = provider.get_log_calls;
  const second = await scan_events(args);
  assertEquals(provider.get_log_calls, calls);
  assertEquals(second.hits.map((hit) => hit.event.block_number), [25, 12]);
  assertEquals(second.next, null);
  assertEquals(second.stopped, "range");
  assertEquals(second.scanned_from, 10);
  assertEquals(second.scanned_to, 30);
});

Deno.test("event scan cache: shifted range fetches only the uncovered gap", async () => {
  const provider = new EventTestProvider();
  const cache = new EventChunkCache();
  const common = {
    provider,
    groups: [group()],
    direction: "desc" as const,
    limit: 100,
    chunk_blocks: 10,
    cache,
    cache_max_block: 35,
  };
  await scan_events({
    ...common,
    from_block: 10,
    to_block: 30,
    start: { block: 30 },
  });
  const before = provider.log_ranges.length;
  const second = await scan_events({
    ...common,
    from_block: 15,
    to_block: 35,
    start: { block: 35 },
  });
  assertEquals(provider.log_ranges.slice(before), [{ from: 31, to: 35 }]);
  assertEquals(second.stopped, "range");
});

Deno.test("event scan cache: empty ranges are covered", async () => {
  const provider = new EventTestProvider();
  const cache = new EventChunkCache();
  const args = {
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 30,
    direction: "desc" as const,
    start: { block: 30 },
    limit: 100,
    chunk_blocks: 10,
    cache,
    cache_max_block: 30,
  };
  await scan_events(args);
  assertEquals(provider.get_log_calls, 3);
  const second = await scan_events(args);
  assertEquals(provider.get_log_calls, 3);
  assertEquals(second.hits, []);
});

Deno.test("event scan cache: blocks above cache_max_block stay live", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply_log(25), supply_log(15)];
  const cache = new EventChunkCache();
  const args = {
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 30,
    direction: "desc" as const,
    start: { block: 30 },
    limit: 100,
    chunk_blocks: 10,
    cache,
    cache_max_block: 20,
  };
  const first = await scan_events(args);
  assertEquals(first.hits.map((hit) => hit.event.block_number), [25, 15]);
  const before = provider.log_ranges.length;
  const second = await scan_events(args);
  const fetched = provider.log_ranges.slice(before);
  assert(fetched.every((range) => range.from >= 21));
  assertEquals(second.hits.map((hit) => hit.event.block_number), [25, 15]);
});

Deno.test("event scan cache: limit cursor continuation serves cached remainder", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply_log(25), supply_log(12)];
  const cache = new EventChunkCache();
  const common = {
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 30,
    direction: "desc" as const,
    chunk_blocks: 10,
    cache,
    cache_max_block: 30,
  };
  await scan_events({ ...common, start: { block: 30 }, limit: 100 });
  const calls = provider.get_log_calls;
  const first = await scan_events({
    ...common,
    start: { block: 30 },
    limit: 1,
  });
  assertEquals(first.hits.map((hit) => hit.event.block_number), [25]);
  assertEquals(first.next, { block: 25, after_log: 0 });
  const next = first.next!;
  const second = await scan_events({ ...common, start: next, limit: 10 });
  assertEquals(second.hits.map((hit) => hit.event.block_number), [12]);
  assertEquals(provider.get_log_calls, calls);
});

Deno.test("event scan cache: deadline stop does not cache and retry scans", async () => {
  const provider = new EventTestProvider();
  provider.logs = [supply_log(15)];
  const cache = new EventChunkCache();
  const common = {
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 30,
    direction: "desc" as const,
    start: { block: 30 },
    limit: 100,
    chunk_blocks: 10,
    cache,
    cache_max_block: 30,
  };
  const stopped = await scan_events({ ...common, deadline_ms: 0 });
  assertEquals(stopped.stopped, "budget");
  assertEquals(provider.get_log_calls, 0);
  const retried = await scan_events(common);
  assert(provider.get_log_calls > 0);
  assertEquals(retried.hits.map((hit) => hit.event.block_number), [15]);
});

Deno.test("event scan cache: shrink retries cache only successful intervals", async () => {
  const provider = new EventTestProvider();
  provider.max_range = 4;
  const cache = new EventChunkCache();
  const args = {
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 20,
    direction: "desc" as const,
    start: { block: 20 },
    limit: 100,
    chunk_blocks: 50,
    cache,
    cache_max_block: 20,
  };
  await scan_events(args);
  const calls = provider.get_log_calls;
  const second = await scan_events(args);
  assertEquals(provider.get_log_calls, calls);
  assertEquals(second.stopped, "range");
});

Deno.test("event scan cache: user filter reuses logs but signatures stay distinct", async () => {
  const provider = new EventTestProvider();
  const other = addr(0x9999n);
  provider.logs = [supply_log(10), supply_log(11, other)];
  const cache = new EventChunkCache();
  const base = {
    provider,
    from_block: 10,
    to_block: 11,
    direction: "desc" as const,
    start: { block: 11 },
    limit: 100,
    chunk_blocks: 10,
    cache,
    cache_max_block: 11,
  };
  const all = await scan_events({ ...base, groups: [group()] });
  assertEquals(all.hits.length, 2);
  const calls = provider.get_log_calls;
  const only_user = (event: DecodedEvent) =>
    event.participants.user === addr(USER);
  const filtered = await scan_events({
    ...base,
    groups: [group(only_user)],
  });
  assertEquals(filtered.hits.map((hit) => hit.event.block_number), [10]);
  assertEquals(provider.get_log_calls, calls);

  const borrow_topics = topics_for(["pool.borrow"], "pool", "v11c");
  await scan_events({
    ...base,
    groups: [group(undefined, [addr(POOL)], borrow_topics)],
  });
  assert(provider.get_log_calls > calls);
});

Deno.test("event scan cache: cached slices respect max_blocks", async () => {
  const provider = new EventTestProvider();
  const cache = new EventChunkCache();
  const common = {
    provider,
    groups: [group()],
    from_block: 10,
    to_block: 30,
    direction: "desc" as const,
    limit: 100,
    chunk_blocks: 10,
    cache,
    cache_max_block: 30,
  };
  await scan_events({ ...common, start: { block: 30 } });
  const calls = provider.get_log_calls;
  const bounded = await scan_events({
    ...common,
    start: { block: 30 },
    max_blocks: 5,
  });
  assertEquals(provider.get_log_calls, calls);
  assertEquals(bounded.stopped, "budget");
  assertEquals(bounded.next, { block: 25 });
});
