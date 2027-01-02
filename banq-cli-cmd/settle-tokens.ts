import { arg_amount } from "../arg/arg-amount.ts";
import { arg_token } from "../arg/arg-token.ts";
import { opt_pool } from "../arg/opt-pool.ts";
import { opt_gas } from "../arg/opt-gas.ts";
import { opt_timeout } from "../arg/opt-timeout.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { addressOf as x } from "../function/address.ts";
import { type CommandResult, DRY_RUN } from "./types.ts";

import { approve } from "./tool/approve.ts";
import { call } from "./tool/call.ts";
import { list_options } from "./tool/completions.ts";
import { prepare_token_command } from "./tool/token-command.ts";

/**
 * settle $AMOUNT $TOKEN [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options(["APOW", "XPOW"], ["--pool", "-p"]);
  }
  const amount = arg_amount(args.rest);
  const token_arg = arg_token(args, args.rest);
  const { address: pool } = opt_pool(args);
  if (!args.broadcast) {
    return [[amount, token_arg.symbol], [DRY_RUN]];
  }
  const { account, token, symbol, value, TOKEN, POOL } =
    await prepare_token_command(args, token_arg, amount, pool);
  ///
  /// approve token allowance
  ///
  const reason = await approve(
    TOKEN,
    x(pool),
    value,
    account,
    opt_gas(args),
    opt_timeout(args),
  );
  if (reason !== null) {
    return [[amount, symbol], [reason]];
  }
  ///
  /// settle token amount
  ///
  return await call(
    () => POOL["settle(address,uint256)"](x(token), value, opt_gas(args)),
    [amount, symbol],
    opt_timeout(args),
  );
}
