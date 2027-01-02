import { arg_token } from "../arg/arg-token.ts";
import { opt_caps } from "../arg/opt-caps.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_decrease } from "../arg/opt-decrease.ts";
import { opt_increase } from "../arg/opt-increase.ts";
import { opt_mode } from "../arg/opt-mode.ts";
import { opt_pool } from "../arg/opt-pool.ts";
import { opt_retry } from "../arg/opt-retry.ts";
import { opt_timeout } from "../arg/opt-timeout.ts";

import { type Argument, ArgumentError, type Mode } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { addressOf as x } from "../function/address.ts";
import { require_provider } from "../function/provider.ts";
import { bimin } from "../function/bimin.ts";
import { wallet } from "../wallet/index.ts";
import { discover, resolve_arg_token } from "../env/registry.ts";
import { type CommandResult, DRY_RUN } from "./types.ts";

import {
  caps_contract,
  pool_contract,
  U112_MAX,
} from "../contract/read/contracts.ts";
import { call } from "./tool/call.ts";
import { list_options } from "./tool/completions.ts";
import { retry_tx } from "./tool/retry-tx.ts";

/**
 * cap-limit --mode=supply|borrow $TOKEN $VALUE [--inc|--dec] [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options(["APOW", "XPOW"], [
      "--increase",
      "--inc",
      "--decrease",
      "--dec",
      "--mode",
      "-M",
      "--pool",
      "-p",
    ]);
  }
  const { op } = opt_op(args);
  const { mode } = opt_mode(args);
  const token_arg = arg_token(args, args.rest);
  const value_raw = args.rest.shift();
  const value = cap_limit_value(value_raw);
  if (!args.broadcast) {
    return [[token_arg.symbol, mode, op, value], [DRY_RUN]];
  }
  const retry_options = opt_retry(args);
  const { contract_run: run } = opt_contract_run(args);
  const { address: pool, name: pool_name } = opt_pool(args);
  const { signer } = await wallet(args);
  const reg = await discover(require_provider(signer), run);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  //
  // relative: dispatch to Caps (incl. pool address)
  //
  if (op === "inc" || op === "dec") {
    const { address: caps } = opt_caps(pool_name, args);
    const CAPS = caps_contract(signer, run, x(caps));
    return retry_tx(args, retry_options, (gas_options) =>
      call(
        () => CAPS[method(mode, op)](x(pool), x(token), value, gas_options),
        [symbol, mode, op, value],
        opt_timeout(args),
      ));
  }
  //
  // absolute: dispatch to Pool (directly)
  //
  const POOL = pool_contract(signer, run, x(pool));
  return retry_tx(args, retry_options, (gas_options) =>
    call(
      () => POOL[method(mode, op)](x(token), value, gas_options),
      [symbol, mode, op, value],
      opt_timeout(args),
    ));
}
function cap_limit_value(value_raw: Argument | undefined): bigint {
  if (value_raw === undefined) return 0n;
  if (
    typeof value_raw !== "string" && typeof value_raw !== "number" &&
    typeof value_raw !== "bigint"
  ) {
    throw new ArgumentError(`invalid value: ${value_raw}`);
  }
  try {
    const value_bin = BigInt(value_raw);
    return bimin(value_bin, U112_MAX);
  } catch {
    throw new ArgumentError(`invalid value: ${value_raw}`);
  }
}
function method(mode: Mode, op: Op) {
  const key = mode === "supply" ? "Supply" : "Borrow";
  if (op === "dec" || op === "inc") {
    return `${op}${key}(address,address,uint112)`;
  }
  return `cap${key}(address,uint256)`;
}
function opt_op(args: BanqArgs): { op: Op } {
  const { increase } = opt_increase(args);
  const { decrease } = opt_decrease(args);
  if (increase && decrease) {
    throw new Error("exclusive --inc and --dec");
  }
  return { op: increase ? "inc" : decrease ? "dec" : "cap" };
}
type Op = "cap" | "inc" | "dec";
