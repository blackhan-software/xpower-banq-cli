import { IndexError } from "../banq-idx/engine/error.ts";
import type { ethers } from "ethers";

import type { RunVersion } from "../arg/types.ts";
import type { Config } from "../cfg/types.ts";
import type { Network } from "../cfg/network.ts";
import type { Registry } from "../env/registry.ts";
import type { RoutescanHolderList } from "../banq-idx/holders/routescan.ts";

export type IdxContext = {
  network: Network;
  chain_id: number;
  run: RunVersion;
  config: Config;
  provider: ethers.AbstractProvider;
  provider_urls: string[];
  registry: () => Promise<Registry>;
  call: <T>(fn: () => Promise<T>, timeout_ms?: number) => Promise<T>;
  cache_root: string;
  routescan?: RoutescanHolderList;
  now: () => number;
  destroy: () => void;
};

export type IdxCommandResult = {
  data: Record<string, unknown>;
  text: string;
  exit_code?: number;
};

export type IdxCommand = (
  ctx: IdxContext,
  args: import("./args.ts").IdxArgs,
) => Promise<IdxCommandResult>;

export const DEFAULT_IDX_TIMEOUT_MS = 15_000;

export function failure_from_error(e: unknown): {
  reason: string;
  message: string;
} {
  if (e instanceof IndexError) {
    return { reason: e.reason, message: e.message };
  }
  return {
    reason: "internal",
    message: e instanceof Error ? e.message : String(e),
  };
}
