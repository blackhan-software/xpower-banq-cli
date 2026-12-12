import type { ethers } from "ethers";

import { fixture_handlers, FixtureProvider, type Reply } from "./fixture.ts";

export const EVENT_BASE_TIME = 1_700_000_000;
export const EVENT_BLOCK_SECONDS = 3_600;

function block_hash(number: number): string {
  return `0x${number.toString(16).padStart(64, "0")}`;
}

export class EventTestProvider extends FixtureProvider {
  head: number;
  logs: ethers.Log[] = [];
  max_range: number | null = null;
  max_addresses: number | null = null;
  log_address_counts: number[] = [];
  log_ranges: Array<{ from: number; to: number }> = [];
  get_log_calls = 0;
  block_calls = 0;
  fail_logs = false;

  constructor(handlers: Map<string, Reply> = fixture_handlers(), head = 200) {
    super(handlers, head);
    this.head = head;
  }

  override getBlockNumber(): Promise<number> {
    return Promise.resolve(this.head);
  }

  block_time(number: number): number {
    return EVENT_BASE_TIME + number * EVENT_BLOCK_SECONDS;
  }

  block_hash(number: number): string {
    return block_hash(number);
  }

  override getBlock(
    blockTag: ethers.BlockTag,
  ): Promise<ethers.Block | null> {
    this.block_calls++;
    const value = blockTag === "latest" || blockTag === "pending" ||
        blockTag === "finalized" || blockTag === "safe"
      ? this.head
      : Number(blockTag);
    if (!Number.isInteger(value) || value < 0 || value > this.head) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      number: value,
      hash: this.block_hash(value),
      parentHash: value > 0
        ? this.block_hash(value - 1)
        : `0x${"00".repeat(32)}`,
      timestamp: this.block_time(value),
    } as ethers.Block);
  }

  override getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    this.get_log_calls++;
    if (this.fail_logs) return Promise.reject(new Error("logs failed"));
    const raw_address = filter?.address;
    const address_list = raw_address === undefined
      ? []
      : (Array.isArray(raw_address) ? raw_address : [raw_address]);
    this.log_address_counts.push(address_list.length);
    if (
      this.max_addresses !== null &&
      address_list.length > this.max_addresses
    ) {
      return Promise.reject(
        new Error(
          `A maximum of ${this.max_addresses} addresses is allowed`,
        ),
      );
    }
    const addresses = raw_address === undefined ? null : new Set(
      address_list.map((a) => String(a).toLowerCase()),
    );
    const from = filter?.fromBlock !== undefined ? Number(filter.fromBlock) : 0;
    const to = filter?.toBlock !== undefined
      ? Number(filter.toBlock)
      : Number.MAX_SAFE_INTEGER;
    this.log_ranges.push({ from, to });
    if (this.max_range !== null && to - from + 1 > this.max_range) {
      return Promise.reject(
        new Error(
          `block range too large: total block range in this request exceeds the maximum of ${this.max_range} blocks`,
        ),
      );
    }
    const first_topic = filter?.topics?.[0];
    const allowed_topics = first_topic === undefined || first_topic === null
      ? null
      : new Set(
        (Array.isArray(first_topic) ? first_topic : [first_topic]).map((t) =>
          String(t).toLowerCase()
        ),
      );
    return Promise.resolve(
      this.logs.filter((log) => {
        if (
          addresses !== null &&
          !addresses.has(String(log.address).toLowerCase())
        ) return false;
        if (log.blockNumber < from || log.blockNumber > to) return false;
        if (
          allowed_topics !== null &&
          !allowed_topics.has(String(log.topics[0]).toLowerCase())
        ) return false;
        return true;
      }),
    );
  }
}

export function event_log(spec: {
  address: string;
  interface: ethers.Interface;
  event: string;
  args: unknown[];
  block: number;
  index?: number;
  block_hash?: string;
}): ethers.Log {
  const fragment = spec.interface.getEvent(spec.event);
  if (fragment === null) throw new Error(`unknown event ${spec.event}`);
  const encoded = spec.interface.encodeEventLog(fragment, spec.args);
  const index = spec.index ?? 0;
  const block_hash = spec.block_hash ??
    `0x${spec.block.toString(16).padStart(64, "0")}`;
  const tx_hash = `0x${
    (BigInt(spec.block) * 10_000n + BigInt(index)).toString(16).padStart(
      64,
      "0",
    )
  }`;
  return {
    address: spec.address,
    topics: encoded.topics,
    data: encoded.data,
    blockNumber: spec.block,
    blockHash: block_hash,
    transactionHash: tx_hash,
    transactionIndex: 0,
    index,
    logIndex: index,
    removed: false,
  } as unknown as ethers.Log;
}
