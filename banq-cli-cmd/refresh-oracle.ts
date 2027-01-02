import { oracle_contract } from "../contract/read/contracts.ts";

import { arg_token } from "../arg/arg-token.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_gas } from "../arg/opt-gas.ts";
import { opt_oracle } from "../arg/opt-oracle.ts";
import { opt_timeout } from "../arg/opt-timeout.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { addressOf as x } from "../function/address.ts";
import { require_provider } from "../function/provider.ts";
import { wallet } from "../wallet/index.ts";
import {
  discover,
  resolve_arg_oracle,
  resolve_arg_token,
} from "../env/registry.ts";
import { type CommandResult, DRY_RUN } from "./types.ts";
import { call } from "./tool/call.ts";
import { list_options } from "./tool/completions.ts";

/**
 * refresh $SOURCE_TOKEN $TARGET_TOKEN [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options(["APOW", "XPOW"], ["--oracle", "-o"]);
  }
  const source_arg = arg_token(args, args.rest);
  const target_arg = arg_token(args, args.rest);
  const oracle_arg = opt_oracle(args);
  if (!args.broadcast) {
    return [[source_arg.symbol, target_arg.symbol], [DRY_RUN]];
  }
  const { contract_run: run } = opt_contract_run(args);
  const { signer } = await wallet(args);
  const reg = await discover(require_provider(signer), run);
  const { address: source, symbol: src_symbol } = resolve_arg_token(
    source_arg,
    reg,
  );
  const { address: target, symbol: tgt_symbol } = resolve_arg_token(
    target_arg,
    reg,
  );
  const { address: oracle } = resolve_arg_oracle(oracle_arg, reg);
  ///
  /// refresh oracle feed
  ///
  const ORACLE = oracle_contract(signer, run, x(oracle));
  return await call(
    () => ORACLE.refresh(x(source), x(target), opt_gas(args)),
    [src_symbol, tgt_symbol],
    opt_timeout(args),
  );
}
