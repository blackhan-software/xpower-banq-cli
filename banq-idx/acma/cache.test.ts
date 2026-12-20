import { assertEquals } from "@std/assert";
import { ethers } from "ethers";

import { acma_abi } from "../../contract/abi/abis.ts";
import type { AcmaCacheData, AcmaEvent } from "./acma-types.ts";
import { scan_acma_cached } from "./cache.ts";

const CHAIN_ID = 43113;
const ACMA_ADDRESS = "0x" + "11".repeat(20);
const IFACE = new ethers.Interface(acma_abi("v11c"));

function acma_log(block: number): ethers.Log {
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
    index: 0,
  } as unknown as ethers.Log;
}

function cache_data(
  from_block: number,
  to_block: number,
  blocks: number[],
): AcmaCacheData {
  return {
    chainId: CHAIN_ID,
    acma: ACMA_ADDRESS,
    fromBlock: from_block,
    toBlock: to_block,
    events: blocks.map((block) => ({
      block,
      logIndex: 0,
      txHash: `0x${block.toString(16).padStart(64, "0")}`,
      kind: "labeled",
      roleId: "10",
      label: `ROLE_${block}`,
    })),
  };
}

class TestProvider {
  ranges: [number, number][] = [];
  logs: ethers.Log[] = [];
  height = 200;
  deploy = 5;

  getBlockNumber(): Promise<number> {
    return Promise.resolve(this.height);
  }

  getCode(_address: string, block?: ethers.BlockTag): Promise<string> {
    const n = block === undefined || block === "latest" || block === "pending"
      ? this.height
      : Number(block);
    return Promise.resolve(n >= this.deploy ? "0x6000" : "0x");
  }

  getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    const from = Number(filter?.fromBlock ?? 0);
    const to = Number(filter?.toBlock ?? this.height);
    this.ranges.push([from, to]);
    return Promise.resolve(
      this.logs.filter((log) =>
        log.blockNumber >= from && log.blockNumber <= to
      ),
    );
  }
}

type Save = {
  from: number;
  to: number;
  events: AcmaEvent[];
};

function store(data: AcmaCacheData | null) {
  const saves: Save[] = [];
  let loads = 0;
  return {
    loads: () => loads,
    saves,
    value: {
      load: (_chain_id: number, _acma: string) => {
        loads++;
        return data;
      },
      save: (
        _chain_id: number,
        _acma: string,
        from: number,
        to: number,
        events: AcmaEvent[],
      ) => {
        saves.push({ from, to, events: [...events] });
      },
    },
  };
}

function provider(value: TestProvider): ethers.Provider {
  return value as unknown as ethers.Provider;
}

Deno.test("acma cache: full hit avoids RPC and filters range", async () => {
  const p = new TestProvider();
  const saved = store(cache_data(0, 200, [10, 50, 150]));
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 100,
    from_block: 40,
    no_cache: false,
    store: saved.value,
  });
  assertEquals(p.ranges, []);
  assertEquals(events.map((e) => e.block), [50]);
  assertEquals(saved.loads(), 1);
  assertEquals(saved.saves, []);
});

Deno.test("acma cache: incremental scan saves new events", async () => {
  const p = new TestProvider();
  p.logs = [acma_log(150)];
  const saved = store(cache_data(0, 100, [50]));
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 200,
    max_blocks: 50,
    no_cache: false,
    store: saved.value,
  });
  assertEquals(p.ranges, [[101, 150], [151, 200]]);
  assertEquals(events.map((e) => e.block), [50, 150]);
  assertEquals(saved.saves.length >= 1, true);
  const last = saved.saves.at(-1)!;
  assertEquals(last.from, 0);
  assertEquals(last.to, 200);
  assertEquals(last.events.map((e) => e.block), [50, 150]);
});

Deno.test("acma cache: incremental scan advances coverage with no new events", async () => {
  const p = new TestProvider();
  const saved = store(cache_data(0, 100, [50]));
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 150,
    max_blocks: 50,
    no_cache: false,
    store: saved.value,
  });
  assertEquals(p.ranges, [[101, 150]]);
  assertEquals(events.map((e) => e.block), [50]);
  assertEquals(saved.saves.length, 1);
  assertEquals(saved.saves[0].from, 0);
  assertEquals(saved.saves[0].to, 150);
  assertEquals(saved.saves[0].events.map((e) => e.block), [50]);
});

Deno.test("acma cache: extended event-free cache avoids a repeat RPC scan", async () => {
  const p = new TestProvider();
  const saved = store(cache_data(0, 150, [50]));
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 150,
    no_cache: false,
    store: saved.value,
  });
  assertEquals(p.ranges, []);
  assertEquals(events.map((e) => e.block), [50]);
  assertEquals(saved.saves, []);
});

Deno.test("acma cache: long event-free scans checkpoint periodically", async () => {
  const p = new TestProvider();
  p.height = 250_000;
  const saved = store(cache_data(0, 0, []));
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 250_000,
    max_blocks: 100_000,
    no_cache: false,
    store: saved.value,
  });
  assertEquals(events, []);
  assertEquals(saved.saves.map((save) => save.to), [100_000, 200_000, 250_000]);
  assertEquals(saved.saves.every((save) => save.from === 0), true);
  assertEquals(saved.saves.at(-1)!.events, []);
});

Deno.test("acma cache: earlier start rescans and overwrites from requested block", async () => {
  const p = new TestProvider();
  p.logs = [acma_log(10), acma_log(80)];
  const saved = store(cache_data(50, 100, [80]));
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 100,
    from_block: 10,
    max_blocks: 100,
    no_cache: false,
    store: saved.value,
  });
  assertEquals(p.ranges, [[10, 100]]);
  assertEquals(events.map((e) => e.block), [10, 80]);
  const last = saved.saves.at(-1)!;
  assertEquals(last.from, 10);
  assertEquals(last.to, 100);
  assertEquals(last.events.map((e) => e.block), [10, 80]);
});

Deno.test("acma cache: missing cache scans from deploy and saves progressively", async () => {
  const p = new TestProvider();
  p.logs = [acma_log(20)];
  const saved = store(null);
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 100,
    max_blocks: 50,
    no_cache: false,
    store: saved.value,
  });
  assertEquals(p.ranges, [[5, 54], [55, 100]]);
  assertEquals(events.map((e) => e.block), [20]);
  assertEquals(saved.saves.length, 2);
  assertEquals(saved.saves[0].to, 54);
  assertEquals(saved.saves.at(-1)!.from, 5);
  assertEquals(saved.saves.at(-1)!.to, 100);
});

Deno.test("acma cache: read-only store works without save", async () => {
  const p = new TestProvider();
  p.logs = [acma_log(120)];
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 150,
    no_cache: false,
    store: { load: () => cache_data(0, 100, [50]) },
  });
  assertEquals(events.map((e) => e.block), [50, 120]);
});

Deno.test("acma cache: no_cache skips load and save", async () => {
  const p = new TestProvider();
  p.logs = [acma_log(20)];
  const saved = store(cache_data(0, 200, [50]));
  const events = await scan_acma_cached({
    provider: provider(p),
    chain_id: CHAIN_ID,
    run: "v11c",
    acma_address: ACMA_ADDRESS,
    to_block: 100,
    no_cache: true,
    store: saved.value,
  });
  assertEquals(saved.loads(), 0);
  assertEquals(saved.saves, []);
  assertEquals(events.map((e) => e.block), [20]);
});
