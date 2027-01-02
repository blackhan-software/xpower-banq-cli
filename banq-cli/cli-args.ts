import { normalize_rest, suffix_n, underscore } from "../arg/parser.ts";
import { ArgumentError, type Mode, type RunVersion } from "../arg/types.ts";
import type { Spinner } from "../etc/cli-spinner.ts";
import { parseArgs } from "../function/parse-args.ts";

const CLI_OPTIONS = {
  default: {
    "acma": undefined as bigint | string | undefined,
    "address": undefined as bigint | string | undefined,
    "addresses": false,
    "asc": false,
    "at": undefined as number | string | undefined,
    "batch_size": undefined as number | string | undefined,
    "broadcast": false,
    "contract_run": undefined as RunVersion | undefined,
    "digits": undefined as number | undefined,
    "event": undefined as string | undefined,
    "from_block": undefined as number | undefined,
    "gas_limit": undefined as bigint | number | string | undefined,
    "hd_path": undefined as string | undefined,
    "help": false,
    "json": false,
    "ledger": false,
    "limit": undefined as number | undefined,
    "mainnet": false,
    "max_blocks": undefined as number | undefined,
    "max_fee_per_gas": undefined as bigint | number | string | undefined,
    "max_priority_fee_per_gas": undefined as
      | number
      | bigint
      | string
      | undefined,
    "mode": undefined as Mode | undefined,
    "model": false,
    "network": undefined as string | undefined,
    "no_cache": false,
    "no_progress": false,
    "nft_id": undefined as number | string | undefined,
    "nonce_length": undefined as number | undefined,
    "oracle": undefined as bigint | string | undefined,
    "page": undefined as number | string | undefined,
    "page_size": undefined as number | string | undefined,
    "page_step": undefined as number | string | undefined,
    "hist_size": undefined as number | string | undefined,
    "percent": undefined as number | undefined,
    "percent_min": undefined as number | undefined,
    "percent_max": undefined as number | undefined,
    "plot": undefined as boolean | string | undefined,
    "pool": undefined as bigint | string | undefined,
    "pow_level": undefined as number | undefined,
    "provider_url": undefined as string | undefined,
    "retry": undefined as number | undefined,
    "retry_gas_factor": undefined as number | undefined,
    "role": undefined as string | undefined,
    "spinner": undefined as Spinner | undefined,
    "testnet": false,
    "increase": false,
    "inc": false,
    "decrease": false,
    "dec": false,
    "to_block": undefined as number | undefined,
    "timestamps": false,
    "to": undefined as bigint | string | undefined,
    "timeout": undefined as number | undefined,
    "tx": false,
    "wait": false,
    "watch": undefined as string | undefined,
    "wrapped": false,
  },
  boolean: [
    "addresses",
    "asc",
    "list_commands",
    "list_options",
    "broadcast",
    "inc",
    "increase",
    "dec",
    "decrease",
    "version",
    "help",
    "json",
    "ledger",
    "mainnet",
    "model",
    "no_cache",
    "no_progress",
    "testnet",
    "timestamps",
    "tx",
    "wait",
    "wrapped",
  ],
  string: [
    "acma",
    "addr",
    "address",
    "batch_size",
    "event",
    "hd_path",
    "network",
    "oracle",
    "pool",
    "provider_url",
    "role",
    "to",
    "watch",
  ],
  alias: {
    "addresses": "a",
    "at": "@",
    "batch_size": "b",
    "broadcast": "Y",
    "contract_run": "V",
    "digits": "d",
    "event": "e",
    "gas_limit": "G",
    "hd_path": "H",
    "help": "h",
    "hist_size": "Z",
    "json": "j",
    "ledger": "l",
    "limit": "n",
    "max_fee_per_gas": "f",
    "max_priority_fee_per_gas": "F",
    "mode": "M",
    "model": "m",
    "no_progress": "P",
    "oracle": "o",
    "page": "#",
    "page_size": "z",
    "page_step": "s",
    "percent": "%",
    "percent_min": "L",
    "percent_max": "R",
    "plot": "g",
    "pool": "p",
    "role": "r",
    "provider_url": "u",
    "timeout": "T",
    "version": "v",
    "watch": "w",
  },
};

const CLI_OPTION_NAMES = new Set<string>([
  ...Object.keys(CLI_OPTIONS.default),
  ...CLI_OPTIONS.boolean,
  ...CLI_OPTIONS.string,
  ...Object.keys(CLI_OPTIONS.alias),
  ...Object.values(CLI_OPTIONS.alias),
]);

/**
 * Parse CLI arguments: hex-literals are treated as bigints.
 */
export function parse(strings: string[]) {
  const { _, ...argv } = parseArgs(suffix_n(strings), {
    ...CLI_OPTIONS,
    string: [...CLI_OPTIONS.string, "_"],
    unknown: (arg, key) => {
      if (key !== undefined) {
        const name = key.replace(/-/g, "_");
        if (!CLI_OPTION_NAMES.has(key) && !CLI_OPTION_NAMES.has(name)) {
          const flag = key.length === 1 ? `-${key}` : `--${key}`;
          throw new ArgumentError(`unknown option: ${flag}`);
        }
      }
      return arg;
    },
  });
  const flags = argv as Record<string, unknown>;
  for (const key of Object.keys(flags)) {
    const value = flags[key];
    if (typeof value === "string" && /^0x[0-9a-f]+n$/i.test(value)) {
      flags[key] = value.slice(0, -1);
    }
  }
  return Object.assign(underscore(argv, CLI_OPTIONS.alias), {
    rest: normalize_rest(_ as string[]),
  });
}
export type BanqArgs = ReturnType<typeof parse>;
