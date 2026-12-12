import { ethers } from "ethers";

import { fixture_handlers, FixtureProvider, type Reply } from "./fixture.ts";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const TRANSFER_IFACE = new ethers.Interface([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export type TransferSpec = {
  address: string;
  from?: string;
  to?: string;
  value: bigint;
  block: number;
  index?: number;
};

export function transfer_log(spec: TransferSpec): ethers.Log {
  const from = spec.from ?? ZERO_ADDRESS;
  const to = spec.to ?? ZERO_ADDRESS;
  const fragment = TRANSFER_IFACE.getEvent("Transfer")!;
  const topics = [
    fragment.topicHash,
    ethers.zeroPadValue(from, 32),
    ethers.zeroPadValue(to, 32),
  ];
  const data = ethers.AbiCoder.defaultAbiCoder().encode(
    ["uint256"],
    [spec.value],
  );
  const index = spec.index ?? 0;
  const hash = `0x${
    (BigInt(spec.block) * 10_000n + BigInt(index)).toString(16).padStart(
      64,
      "0",
    )
  }`;
  return {
    address: spec.address,
    topics,
    data,
    blockNumber: spec.block,
    logIndex: index,
    index,
    transactionHash: hash,
    removed: false,
  } as unknown as ethers.Log;
}

export class HolderTestProvider extends FixtureProvider {
  head: number;
  deploy_block: number;
  logs: ethers.Log[] = [];
  fail_logs = false;
  max_range: number | null = null;
  get_log_calls = 0;
  block_calls = 0;

  constructor(
    handlers: Map<string, Reply> = fixture_handlers(),
    head = 100,
    deploy_block = 10,
  ) {
    super(handlers, head);
    this.head = head;
    this.deploy_block = deploy_block;
  }

  override getBlockNumber(): Promise<number> {
    this.block_calls++;
    return Promise.resolve(this.head);
  }

  override getCode(
    _address: string,
    blockTag?: ethers.BlockTag,
  ): Promise<string> {
    const tag = blockTag === undefined || blockTag === "latest" ||
        blockTag === "pending"
      ? this.head
      : Number(blockTag);
    const code = Number.isFinite(tag) && tag >= this.deploy_block
      ? "0x6000"
      : "0x";
    return Promise.resolve(code);
  }

  override getLogs(filter?: ethers.Filter): Promise<ethers.Log[]> {
    this.get_log_calls++;
    if (this.fail_logs) return Promise.reject(new Error("logs failed"));
    const address = filter?.address
      ? String(filter.address).toLowerCase()
      : null;
    const from = filter?.fromBlock !== undefined ? Number(filter.fromBlock) : 0;
    const to = filter?.toBlock !== undefined
      ? Number(filter.toBlock)
      : Number.MAX_SAFE_INTEGER;
    if (this.max_range !== null && to - from + 1 > this.max_range) {
      return Promise.reject(
        new Error(
          `block range too large: total block range in this request exceeds the maximum of ${this.max_range} blocks`,
        ),
      );
    }
    return Promise.resolve(
      this.logs.filter((log) =>
        (address === null ||
          String(log.address).toLowerCase() === address) &&
        log.blockNumber >= from && log.blockNumber <= to
      ),
    );
  }
}
