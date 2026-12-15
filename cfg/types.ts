import type { RunVersion } from "../arg/types.ts";

/**
 * Typed configuration tree, parsed from `yml/banq.{net}.yaml` layers.
 *
 * All contract addresses and hex literals MUST be quoted in YAML; an
 * unquoted `0x…` scalar is coerced to a number by the YAML parser, which
 * drops leading zeros/casing and fails validation in `cfg/load.ts`.
 */
export interface Config {
  /** RPC endpoints for the provider pool (was `PROVIDER_URL`). */
  provider: {
    urls: string[];
  };
  /** Default contract-run for address resolution (was `CONTRACT_RUN`). */
  contract_run?: RunVersion;
  /** Signer defaults (was `PRIVATE_KEY` / `HD_PATH`). */
  accounts?: {
    private_key?: string;
    hd_path?: string;
  };
  /** Static on-chain addresses, keyed by run version. */
  contracts: {
    /** Default caps address per run (P000–P006). */
    caps: Partial<Record<RunVersion, string>>;
    /** Per-pool caps overrides (e.g. P001), keyed by pool name then run. */
    pool_caps: Record<string, Partial<Record<RunVersion, string>>>;
    pools: Record<string, Partial<Record<RunVersion, string>>>;
  };
  /** Role labels → address, folded from `.env.contacts` (`{ROLE}_ADDRESS`). */
  contacts?: Record<string, string>;
  /**
   * Additional historical contracts for event scanning. Active pool addresses
   * are supplied automatically by the runtime; this list retains retired
   * deployments and optionally direct child contracts.
   */
  events?: {
    contracts: EventContractConfig[];
    /** Default look-back window when no lower bound is supplied. */
    window_days?: number;
    /** Maximum blocks scanned per `get_events` page. */
    max_blocks?: number;
    /** Time budget for one `get_events` scan. */
    deadline_ms?: number;
    /** Maximum time for one RPC request during an event scan. */
    request_timeout_ms?: number;
    /** Initial `eth_getLogs` block chunk size. */
    chunk_blocks?: number;
    /** Upper bound for adaptive `eth_getLogs` chunk growth. */
    chunk_blocks_max?: number;
  };
}

export type EventContractConfig = {
  address: string;
  run: RunVersion;
  family: "pool" | "position" | "vault" | "wrapper";
  pool?: string;
  market_token?: string;
  asset?: string;
};
