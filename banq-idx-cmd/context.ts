import type { ethers } from "ethers";

import type { RunVersion } from "../arg/types.ts";
import {
  apply_config_env,
  load_runtime_config,
  type RuntimeConfig,
} from "../cfg/runtime.ts";
import { type Network, resolve_network } from "../cfg/network.ts";
import type { Config } from "../cfg/types.ts";
import { acma_cache_dir } from "../banq-idx/acma/acma-cache.ts";
import { RoutescanHolderList } from "../banq-idx/holders/routescan.ts";
import { IndexError } from "../banq-idx/engine/error.ts";
import { discover, type Registry } from "../env/registry.ts";
import { provider_ring } from "../function/provider.ts";
import { with_timeout } from "../function/with-timeout.ts";
import { DEFAULT_IDX_TIMEOUT_MS, type IdxContext } from "./types.ts";

export const IDX_CHAIN_ID: Record<Network, number> = {
  mainnet: 43114,
  testnet: 43113,
};

export type IdxBootstrap = {
  network: Network;
  runtime: RuntimeConfig;
};

export type IdxBootstrapOptions = {
  local?: boolean;
  base_dir?: string;
  env?: {
    get(key: string): string | undefined;
    set(key: string, value: string): void;
  };
};

export function resolve_idx_bootstrap(
  opts: Pick<
    import("./args.ts").IdxArgs,
    "mainnet" | "testnet" | "network" | "run" | "rpc"
  >,
  options: IdxBootstrapOptions = {},
): IdxBootstrap {
  const env = options.env ?? Deno.env;
  const network = resolve_network(
    {
      mainnet: opts.mainnet,
      testnet: opts.testnet,
      network: opts.network,
    },
    {
      env_name: "BANQ_IDX_NETWORK",
      get_env: (name) => env.get(name),
    },
  );
  const runtime = load_runtime_config(network, {
    local: options.local ?? !Deno.build.standalone,
    base_dir: options.base_dir,
    run: opts.run,
    provider_urls: opts.rpc,
    env,
  });
  return { network, runtime };
}

/** Apply config defaults without signer keys, then pin the resolved run/ring. */
export function apply_idx_env(
  runtime: RuntimeConfig,
  env: IdxBootstrapOptions["env"] = Deno.env,
): void {
  apply_config_env(env!, runtime.values, {
    mode: "overwrite",
    include_accounts: false,
  });
  env!.set("CONTRACT_RUN", runtime.run);
  env!.set("PROVIDER_URL", runtime.urls.join(","));
}

export type IdxContextOptions = {
  network: Network;
  run: RunVersion;
  config: Config;
  provider: ethers.AbstractProvider;
  provider_urls?: string[];
  chain_id?: number;
  timeout_ms?: number;
  cache_root?: string;
  routescan?: RoutescanHolderList;
  now?: () => number;
  destroy?: () => void;
  registry?: () => Promise<Registry>;
};

/** Build a context around an existing provider (used by tests and open_context). */
export function idx_context(options: IdxContextOptions): IdxContext {
  const timeout_ms = options.timeout_ms ?? DEFAULT_IDX_TIMEOUT_MS;
  const chain_id = options.chain_id ?? IDX_CHAIN_ID[options.network];
  let registry: Promise<Registry> | undefined;
  const registry_fn = options.registry ??
    (() => {
      registry ??= discover(options.provider, options.run);
      return registry;
    });
  return {
    network: options.network,
    chain_id,
    run: options.run,
    config: options.config,
    provider: options.provider,
    provider_urls: options.provider_urls ?? options.config.provider.urls,
    registry: registry_fn,
    call: <T>(fn: () => Promise<T>, ms: number = timeout_ms): Promise<T> =>
      with_timeout(
        fn(),
        ms,
        () => new IndexError("timeout", `command exceeded ${ms}ms`),
      ),
    cache_root: options.cache_root ?? acma_cache_dir(),
    ...(options.routescan === undefined
      ? {}
      : { routescan: options.routescan }),
    now: options.now ?? (() => Date.now()),
    destroy: options.destroy ?? (() => {}),
  };
}

export type OpenIdxContextOptions = {
  network: Network;
  run: RunVersion;
  urls: string[];
  config: Config;
  timeout_ms?: number;
  cache_root?: string;
  now?: () => number;
};

/** Open a provider ring, verify the chain id, and build a context. */
export async function open_idx_context(
  options: OpenIdxContextOptions,
): Promise<IdxContext> {
  const chain_id = IDX_CHAIN_ID[options.network];
  const ring = provider_ring(options.urls);
  try {
    const network = await with_timeout(
      ring.provider.getNetwork(),
      options.timeout_ms ?? DEFAULT_IDX_TIMEOUT_MS,
      () => new IndexError("timeout", "provider network detection timed out"),
    );
    if (Number(network.chainId) !== chain_id) {
      throw new IndexError(
        "wrong_network",
        `RPC serves chain ${network.chainId}, expected ${chain_id} (${options.network})`,
      );
    }
    const routescan = new RoutescanHolderList({
      network: options.network,
      chain_id,
      api_key: Deno.env.get("BANQ_ROUTESCAN_API_KEY") ??
        Deno.env.get("ROUTESCAN_API_KEY"),
    });
    return idx_context({
      network: options.network,
      run: options.run,
      config: options.config,
      provider: ring.provider,
      provider_urls: options.urls,
      chain_id,
      timeout_ms: options.timeout_ms,
      cache_root: options.cache_root,
      routescan,
      now: options.now,
      destroy: () => {
        ring.destroy();
        routescan.clear();
      },
    });
  } catch (e) {
    ring.destroy();
    throw e;
  }
}

export function require_idx_chain_id(network: Network): number {
  return IDX_CHAIN_ID[network];
}
