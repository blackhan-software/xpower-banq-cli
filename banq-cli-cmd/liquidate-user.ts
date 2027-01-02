import { pool_contract } from "../contract/read/contracts.ts";

import { arg_address } from "../arg/arg-address.ts";
import { arg_number } from "../arg/arg-number.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_gas } from "../arg/opt-gas.ts";
import { opt_pool } from "../arg/opt-pool.ts";
import { opt_timeout } from "../arg/opt-timeout.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { addressOf as x } from "../function/address.ts";
import { wallet } from "../wallet/index.ts";
import { type CommandResult, DRY_RUN } from "./types.ts";

import { call } from "./tool/call.ts";
import { list_options } from "./tool/completions.ts";

/**
 * liquidate $VICTIM_ADDRESS [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options([], ["--pool", "-p"]);
  }
  const user = arg_address(args.rest);
  const partial_exp = arg_number(args.rest, 0);
  const { address: pool } = opt_pool(args);
  if (!args.broadcast) {
    return [[x(user), partial_exp], [DRY_RUN]];
  }
  const { contract_run: run } = opt_contract_run(args);
  const { signer } = await wallet(args);
  ///
  /// liquidate user position(s)
  ///
  const POOL = pool_contract(signer, run, x(pool));
  return await call(
    () => POOL.liquidate(x(user), partial_exp, opt_gas(args)),
    [x(user), partial_exp],
    opt_timeout(args),
  );
}
