import { ArgumentError } from "../arg/types.ts";

export type Network = "mainnet" | "testnet";

export const NETWORKS: readonly Network[] = ["mainnet", "testnet"];
export const DEFAULT_NETWORK: Network = "mainnet";

export type NetworkFlags = {
  mainnet?: boolean;
  testnet?: boolean;
  network?: string;
};

export type NetworkOptions = {
  env_name?: string;
  get_env?: (name: string) => string | undefined;
  default?: Network;
};

/**
 * Resolve the network from flags, an environment variable, and a fallback.
 *
 * Precedence: explicit flags > env var > default (mainnet). Conflicting or
 * invalid values throw {@link ArgumentError}.
 */
export function resolve_network(
  opts: NetworkFlags,
  options: NetworkOptions = {},
): Network {
  const env_name = options.env_name ?? "BANQ_NETWORK";
  const get_env = options.get_env ?? ((name: string) => Deno.env.get(name));
  const explicit = [
    opts.mainnet ? "mainnet" : undefined,
    opts.testnet ? "testnet" : undefined,
    opts.network,
  ]
    .filter((value): value is string =>
      typeof value === "string" && value.trim() !== ""
    )
    .map((value) => value.trim().toLowerCase());
  const unique = [...new Set(explicit)];
  if (unique.length > 1) {
    throw new ArgumentError(`conflicting networks: ${unique.join(", ")}`);
  }
  if (unique.length === 1) {
    return validate_network(unique[0]);
  }
  const from_env = get_env(env_name)?.trim().toLowerCase();
  if (from_env !== undefined && from_env !== "") {
    return validate_network(from_env);
  }
  return options.default ?? DEFAULT_NETWORK;
}

function validate_network(value: string): Network {
  if (value !== "mainnet" && value !== "testnet") {
    throw new ArgumentError(`invalid network: ${value}`);
  }
  return value;
}
