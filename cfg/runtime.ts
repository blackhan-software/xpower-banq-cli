import { resolveProviderUrls } from "../arg/opt-provider-url.ts";
import { resolve_run_version, type RunVersion } from "../arg/types.ts";
import { flatten } from "./flatten.ts";
import { load_config } from "./load.ts";
import type { Network } from "./network.ts";
import type { Config } from "./types.ts";

export type EnvLike = {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
};

/** Process environment keys that carry signer material. */
const SIGNER_ENV_KEYS = new Set(["PRIVATE_KEY", "HD_PATH"]);

export type RuntimeConfig = {
  config: Config;
  /** Full flattened dotenv view of the config (including signer keys). */
  values: Record<string, string>;
  run: RunVersion;
  urls: string[];
};

export type RuntimeConfigOptions = {
  local?: boolean;
  base_dir?: string;
  /** Explicit contract-run override (e.g. a CLI flag). */
  run?: string;
  /** Explicit provider URLs override (replaces the configured ring). */
  provider_urls?: string | string[];
  /** Environment used for shell overrides; defaults to `Deno.env`. */
  env?: EnvLike;
};

/**
 * Load config and resolve the runtime facts shared by all entry points:
 * the config tree, flattened dotenv values, contract run, and provider ring.
 *
 * Precedence: explicit flags > existing environment > config defaults.
 * Source runs include the local overlay; compiled binaries use base YAML only.
 */
export function load_runtime_config(
  network: Network,
  opts: RuntimeConfigOptions = {},
): RuntimeConfig {
  const env = opts.env ?? Deno.env;
  const config = load_config(network, {
    local: opts.local ?? !Deno.build.standalone,
    base_dir: opts.base_dir,
  });
  const values = flatten(config);
  const run = resolve_run_version(
    opts.run ?? env.get("CONTRACT_RUN") ?? config.contract_run ?? "v12a",
  );
  const urls = resolveProviderUrls(
    opts.provider_urls,
    config.provider.urls,
    env.get("PROVIDER_URL"),
  );
  return { config, values, run, urls };
}

/**
 * Apply flattened config values to an environment map.
 *
 * `defaults` preserves existing values (CLI behaviour); `overwrite` replaces
 * them. Signer keys are skipped unless `include_accounts` is true.
 */
export function apply_config_env(
  env: EnvLike,
  values: Record<string, string>,
  opts: {
    mode?: "defaults" | "overwrite";
    include_accounts?: boolean;
  } = {},
): void {
  const mode = opts.mode ?? "defaults";
  const include_accounts = opts.include_accounts ?? true;
  for (const [key, value] of Object.entries(values)) {
    if (!include_accounts && SIGNER_ENV_KEYS.has(key)) continue;
    if (mode === "defaults" && env.get(key) !== undefined) continue;
    env.set(key, value);
  }
}

/**
 * Load a network's config and apply it as defaults to the process environment.
 *
 * Existing environment variables win, matching `--env` behavior: shell
 * overrides (e.g. `PROVIDER_URL`, `PRIVATE_KEY`, `CONTRACT_RUN`) are preserved.
 * Source runs include the gitignored local overlay; compiled binaries only use
 * the embedded base YAML.
 */
export function apply_config_defaults(
  network: Network,
  opts: { local?: boolean; base_dir?: string; env?: EnvLike } = {},
): Record<string, string> {
  const env = opts.env ?? Deno.env;
  const config = load_config(network, {
    local: opts.local ?? !Deno.build.standalone,
    base_dir: opts.base_dir,
  });
  const values = flatten(config);
  apply_config_env(env, values, { mode: "defaults", include_accounts: true });
  return values;
}
