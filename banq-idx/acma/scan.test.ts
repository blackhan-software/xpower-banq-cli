import { assert, assertEquals, assertRejects } from "@std/assert";
import { ethers } from "ethers";

import { acma_abi } from "../../contract/abi/abis.ts";
import { scan_acma_logs } from "./scan.ts";

const ACMA_ADDRESS = "0x" + "11".repeat(20);
const IFACE = new ethers.Interface(acma_abi("v11c"));

function acma_log(block: number, index = 0): ethers.Log {
  const fragment = IFACE.getEvent("RoleLabel")!;
  const encoded = IFACE.encodeEventLog(fragment, [10n, `ROLE_${block}`]);
  return {
    address: ACMA_ADDRESS,
    blockNumber: block,
    blockHash: "0x" + "00".repeat(32),
    transactionHash: `0x${block.toString(16).padStart(64, "0")}`,
    transactionIndex: 0,
    removed: false,
    topics: encoded.topics,
    data: encoded.data,
    index,
  } as unknown as ethers.Log;
}

class TestProvider {
  ranges: [number, number][] = [];
  max_range: number | null = null;
  logs: ethers.Log[] = [];

  getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    const from = Number(filter?.fromBlock ?? 0);
    const to = Number(filter?.toBlock ?? 0);
    this.ranges.push([from, to]);
    if (this.max_range !== null && to - from + 1 > this.max_range) {
      return Promise.reject(
        new Error(
          `block range too large: exceeds maximum of ${this.max_range} blocks`,
        ),
      );
    }
    return Promise.resolve(
      this.logs.filter((log) =>
        log.blockNumber >= from && log.blockNumber <= to
      ),
    );
  }
}

function provider(value: TestProvider): ethers.Provider {
  return value as unknown as ethers.Provider;
}

Deno.test("acma scan: chunks, callbacks, and sorts events", async () => {
  const p = new TestProvider();
  p.logs = [acma_log(10), acma_log(40), acma_log(75)];
  const blocks: [number, number, number][] = [];
  const chunks: [number, number][] = [];
  const batches: [number, number][] = [];
  const events = await scan_acma_logs({
    provider: provider(p),
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    from_block: 0,
    to_block: 99,
    chunk_blocks: 30,
    on_block: (cursor, from, to) => blocks.push([cursor, from, to]),
    on_chunk: (chunk, scanned_to) => chunks.push([chunk.length, scanned_to]),
    on_batch: (all, scanned_to) => batches.push([all.length, scanned_to]),
  });
  assertEquals(p.ranges, [[0, 29], [30, 59], [60, 89], [90, 99]]);
  assertEquals(blocks[0], [0, 0, 99]);
  assertEquals(chunks, [[1, 29], [1, 59], [1, 89], [0, 99]]);
  assertEquals(batches, [[1, 29], [2, 59], [3, 89], [3, 99]]);
  assertEquals(events.map((e) => e.block), [10, 40, 75]);
  assertEquals(events[0].label, "ROLE_10");
});

Deno.test("acma scan: shrinks on RPC range limit", async () => {
  const p = new TestProvider();
  p.max_range = 25;
  let shrink: number | null = null;
  const events = await scan_acma_logs({
    provider: provider(p),
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    from_block: 0,
    to_block: 99,
    chunk_blocks: 50,
    on_shrink: (next) => {
      shrink = next;
    },
  });
  assertEquals(shrink, 25);
  assertEquals(events, []);
  assert(p.ranges.some(([from, to]) => to - from + 1 <= 25));
  assertEquals(p.ranges.at(-1), [75, 99]);
});

Deno.test("acma scan: stops when requested and rethrows unrelated errors", async () => {
  const p = new TestProvider();
  let calls = 0;
  await scan_acma_logs({
    provider: provider(p),
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    from_block: 0,
    to_block: 99,
    chunk_blocks: 10,
    should_stop: () => calls >= 1,
    on_chunk: () => {
      calls++;
    },
  });
  assertEquals(p.ranges.length, 1);

  const failing = {
    getLogs: () => Promise.reject(new Error("boom")),
  } as unknown as ethers.Provider;
  await assertRejects(() =>
    scan_acma_logs({
      provider: failing,
      run: "v11c",
      acma_address: ACMA_ADDRESS,
      from_block: 0,
      to_block: 10,
    })
  );
});
