import { ArgumentError, type CommandResult } from "../banq-cli-cmd/types.ts";

import * as process from "node:process";
import { resolve_network } from "../cfg/network.ts";
import { apply_config_defaults } from "../cfg/runtime.ts";
import { Spinner } from "../etc/cli-spinner.ts";
import pkg from "../package.json" with { type: "json" };
import type { Command } from "./cli-types.ts";
import { type BanqArgs, parse } from "./cli-args.ts";
import { cli_banq } from "./cli-router.ts";
import {
  format_json_result,
  format_text_result,
  has_failure,
} from "./cli-output.ts";

import "../function/json.ts"; // JSON.stringify for bigints

if (import.meta.main) {
  const args = parse(Deno.args);
  if (args.list_commands) {
    if (args.rest.length === 0) {
      console.log([
        "supply",
        "su",
        "borrow",
        "bo",
        "settle",
        "se",
        "redeem",
        "re",
        "liquidate",
        "li",
        "refresh",
        "rf",
        "retwap",
        "rt",
        "reindex",
        "ri",
        "health-of",
        "ho",
        "rates-of",
        "ro",
      ].join(" "));
      console.log([
        "xpow-init",
        "xi",
        "xpow-mine",
        "xm",
        "xpow-mint",
        "xt",
      ].join(" "));
      console.log([
        "apow-claim-batch",
        "acb",
        "apow-claim",
        "ac",
      ].join(" "));
      console.log([
        "cap-limit",
        "cap",
        "cl",
      ].join(" "));
      console.log([
        "acma",
      ].join(" "));
    }
    Deno.exit(0);
  }
  if (args.list_options) {
    if (args.rest.length === 0) {
      console.log([
        "--version",
        "-v",
        "--help",
        "-h",
        "--mainnet",
        "--testnet",
        "--network",
      ].join(" "));
      Deno.exit(0);
    }
  }
  if (args.version) {
    console.log(`banq v${pkg.version}`);
    Deno.exit(0);
  }
  if (args.help || args.rest.length === 0) {
    const help = await import("./cli-help.ts");
    help.default(args);
    Deno.exit(0);
  }
  const network = (() => {
    try {
      return resolve_network(args, { env_name: "BANQ_NETWORK" });
    } catch (e) {
      console.error(`banq: ${e instanceof Error ? e.message : String(e)}`);
      Deno.exit(2);
    }
  })();
  try {
    apply_config_defaults(network, {
      local: !Deno.build.standalone,
      base_dir: `${import.meta.dirname ?? "."}/..`,
    });
  } catch (e) {
    console.error(
      `banq: cannot load ${network} config: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
    Deno.exit(2);
  }
  const spinner = !args.no_progress
    ? new Spinner({ stream: process.stderr })
    : null;
  if (spinner) args.spinner = spinner;
  spinner?.start();
  try {
    let failed = false;
    for await (const item of cli_banq(args)) {
      spinner?.stop(true);
      if (has_failure(item[2])) failed = true;
      console_log(item, args);
      spinner?.start();
    }
    if (failed) Deno.exitCode = 1;
  } catch (e) {
    spinner?.stop(true);
    if (e instanceof ArgumentError) {
      console.error(e.message);
      Deno.exit(1);
    }
    console.error(
      `banq: ${e instanceof Error ? e.message : String(e)}`,
    );
    Deno.exit(1);
  } finally {
    spinner?.stop(true);
  }
}
function console_log(
  [cmd, cmd_args, results]: [Command, ...CommandResult],
  args: BanqArgs,
) {
  const sep = cmd_args.length > 0 ? " " : "";
  for (const result of results) {
    if (args.json) {
      console.log(format_json_result(result));
    } else if (typeof result === "string" && result.includes("\n")) {
      console.log(result);
    } else {
      const cmd_text = `${cmd}${sep}${cmd_args.join(" ")}`;
      console.log(`${cmd_text} ${format_text_result(result)}`);
    }
  }
}
