import type { ethers } from "ethers";

import { opt_watch } from "../../arg/opt-watch.ts";
import { blockRange } from "../../function/block-range.ts";
import { blockSearch } from "../../banq-idx/scan/block-search.ts";
import type { BanqArgs } from "../../banq-cli/cli-args.ts";
import type { CommandResult } from "../types.ts";

export type WatchHandlers = {
  all: (args: BanqArgs, dlt: number) => Promise<CommandResult>;
  in: (
    args: BanqArgs,
    range: [number, number?],
  ) => Promise<CommandResult>;
  live: (args: BanqArgs) => Promise<CommandResult>;
  execute: (args: BanqArgs) => Promise<CommandResult>;
};

/** Dispatch `--watch` modes to the matching command implementation. */
export async function dispatch_watch(
  args: BanqArgs,
  handlers: WatchHandlers,
): Promise<CommandResult> {
  const [watch, range] = opt_watch(args);
  if (watch && range && range[1] === Infinity) {
    return await handlers.all(args, range[0]);
  }
  if (watch && range) {
    return await handlers.in(args, range);
  }
  if (watch) {
    return await handlers.live(args);
  }
  return await handlers.execute(args);
}

export async function query_event_logs(
  contract: ethers.Contract,
  event: string,
  provider: ethers.Provider,
  range: [number, number?],
): Promise<ethers.EventLog[]> {
  const block_number = await provider.getBlockNumber();
  const [lhs_block, rhs_block] = blockRange(block_number, range);
  const event_logs = await contract.queryFilter(
    event,
    lhs_block,
    rhs_block,
  );
  return event_logs as ethers.EventLog[];
}

export async function scan_event_logs(
  contract: ethers.Contract,
  event: string,
  provider: ethers.Provider,
  address: string,
  dlt: number,
  on_log: (log: ethers.EventLog) => void,
): Promise<void> {
  const deploy_block = await blockSearch(provider, address);
  const block_number = await provider.getBlockNumber();
  for (
    let cursor = deploy_block;
    cursor <= block_number;
    cursor += dlt
  ) {
    const chunk_end = Math.min(cursor + dlt - 1, block_number);
    const event_logs = await contract.queryFilter(
      event,
      cursor,
      chunk_end,
    );
    for (const ev_log of event_logs as ethers.EventLog[]) {
      on_log(ev_log);
    }
  }
}
