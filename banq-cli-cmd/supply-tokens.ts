import TOKEN_ABI from "../contract/abi/erc20-abi.json" with { type: "json" };
import { pool_abi } from "../contract/abi/abis.ts";

import { ethers, parseUnits } from "ethers";

import { arg_amount } from "../arg/arg-amount.ts";
import { arg_token } from "../arg/arg-token.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_pool } from "../arg/opt-pool.ts";
import { opt_gas } from "../arg/opt-gas.ts";
import { opt_timeout } from "../arg/opt-timeout.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { addressOf as x } from "../function/address.ts";
import { wallet } from "../wallet/index.ts";
import { discover, resolve_arg_token } from "../env/registry.ts";
import { BROADCAST, type CommandResult, DRY_RUN } from "./types.ts";

import { approve } from "./tool/approve.ts";
import { call } from "./tool/call.ts";
import { list_options } from "./tool/completions.ts";
import { supply_difficulty_of } from "../contract/read/pow.ts";
import { pow_send } from "./tool/pow-tx.ts";

/**
 * supply $AMOUNT $TOKEN [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options(["APOW", "XPOW"], ["--pool", "-p", "--timeout", "-T"]);
  }
  const amount = arg_amount(args.rest);
  const token_arg = arg_token(args, args.rest);
  const { address: pool } = opt_pool(args);
  if (!args.broadcast) {
    return [[amount, token_arg.symbol], [DRY_RUN]];
  }
  const { contract_run: run } = opt_contract_run(args);
  const { signer, account } = await wallet(args);
  const reg = await discover(signer.provider!, run);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  ///
  /// approve token allowance
  ///
  const TOKEN = new ethers.Contract(x(token), TOKEN_ABI, signer);
  const value = parseUnits(`${amount}`, await TOKEN.decimals());
  const reason = await approve(
    TOKEN,
    x(pool),
    value,
    account,
    opt_gas(args),
  );
  if (reason !== null) {
    return [[amount, symbol], [reason]];
  }
  ///
  /// supply token amount
  ///
  const POOL = new ethers.Contract(x(pool), pool_abi(run), signer);
  const difficulty = await supply_difficulty_of(POOL, x(token), value);
  if (difficulty > 0n) {
    const reason = await pow_send({
      pool: POOL,
      signer,
      selector: "supply(address,uint256)",
      token: x(token),
      value,
      difficulty,
      timeout: opt_timeout(args),
      gas: opt_gas(args),
    });
    return [[amount, symbol], [reason ?? BROADCAST]];
  }
  return await call(
    () => POOL["supply(address,uint256)"](x(token), value, opt_gas(args)),
    [amount, symbol],
  );
}
