import { revert_reason_of } from "../contract/revert-reason.ts";
import { Decimal } from "decimal.js";
import { isCallException } from "ethers";

import { arg_address } from "../arg/arg-address.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_digits } from "../arg/opt-digits.ts";
import { opt_pool } from "../arg/opt-pool.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { addressOf as x } from "../function/address.ts";
import { require_provider } from "../function/provider.ts";
import { pool_contract, token_contract } from "../contract/read/contracts.ts";
import {
  read_health,
  read_position_balances,
} from "../contract/read/position.ts";
import { wallet } from "../wallet/index.ts";
import { type CommandResult, DRY_RUN, failure } from "./types.ts";
import { list_options } from "./tool/completions.ts";
import { mapBy } from "../function/map-by.ts";

/**
 * health-of $USER_ADDRESS [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options([], ["--digits", "-d", "--pool", "-p"]);
  }
  const user = arg_address(args.rest);
  const { address: pool } = opt_pool(args);
  const digits = opt_digits(args);
  if (!args.broadcast) {
    return [[x(user)], [DRY_RUN]];
  }
  const { contract_run: run } = opt_contract_run(args);
  const { signer } = await wallet(args, true);
  ///
  /// user position(s) incl. health
  ///
  const POOL = pool_contract(signer, run, x(pool));
  const provider = require_provider(signer);
  try {
    const [health, tokens] = await Promise.all([
      read_health(POOL, user),
      POOL.tokens() as Promise<string[]>,
    ]);
    const borrow = new Decimal(health.wnav_borrow.toString());
    const supply = new Decimal(health.wnav_supply.toString());
    const ratio = supply.div(borrow); // supply -vs- borrow
    const positions = await Promise.all(
      tokens.map(async (token) => {
        const TOKEN = token_contract(signer, token);
        const [balances, symbol, decimals] = await Promise.all([
          read_position_balances(provider, POOL, run, BigInt(token), user),
          TOKEN.symbol() as Promise<string>,
          TOKEN.decimals() as Promise<bigint>,
        ]);
        return {
          supply: balances.supply,
          borrow: balances.borrow,
          symbol,
          decimals,
        };
      }),
    );
    const positions_exp = positions.map((p) => ({
      supply: new Decimal(p.supply.toString()).div(
        new Decimal(10).pow(Number(p.decimals)),
      ),
      borrow: new Decimal(p.borrow.toString()).div(
        new Decimal(10).pow(Number(p.decimals)),
      ),
      symbol: p.symbol,
    })).map((p) => ({
      supply: p.supply.toExponential(digits),
      borrow: p.borrow.toExponential(digits),
      symbol: p.symbol,
    }));
    const positions_map = mapBy(positions_exp, "symbol", {
      health: ratio.toExponential(digits),
    });
    return [[x(user)], [JSON.stringify(positions_map)]];
  } catch (e) {
    if (isCallException(e)) {
      return [[x(user)], [failure(revert_reason_of(e))]];
    }
    throw e;
  }
}
