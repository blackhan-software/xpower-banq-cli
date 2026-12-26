import { arg_token_by } from "../arg/arg-token-by.ts";
import { opt_nft_ids } from "../arg/opt-nft-id.ts";
import { opt_timeout } from "../arg/opt-timeout.ts";
import { opt_to } from "../arg/opt-to.ts";

import { addressOf as x } from "../function/address.ts";
import { assert } from "../function/assert.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { type CommandResult, DRY_RUN } from "./types.ts";
import { list_options } from "./tool/completions.ts";
import {
  claim_pool_of,
  resolve_claim_context,
  resolve_claim_nonce,
  send_claim,
} from "./tool/apow-claim.ts";

/**
 * apow-claim-batch [$APOW] [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options(["APOW"], ["--timeout", "-T"]);
  }
  const token_arg = arg_token_by(args, args.rest, "APOW");
  const nft_ids = opt_nft_ids(args);
  assert(nft_ids, `invalid nft-id`);
  const { address: to } = opt_to(args);
  if (!args.broadcast) {
    return [[token_arg.symbol, ...nft_ids, x(to)], [DRY_RUN]];
  }
  const context = await resolve_claim_context(args, token_arg, to);
  if (Array.isArray(context)) return context;
  const { run, symbol, tx_origin, to_address, apow, mty } = context;
  const [pool, amounts] = await Promise.all([
    claim_pool_of(context),
    mty.mintableBatch(x(to_address), nft_ids) as Promise<bigint[]>,
  ]);
  const amount = Array.from(amounts).reduce(
    (sum, a) => sum + a,
    0n,
  );
  const nonce = await resolve_claim_nonce(
    run,
    pool,
    apow.target,
    x(to_address),
    x(tx_origin),
    amount,
    opt_timeout(args),
  );
  return await send_claim(args, symbol, (gas_options) =>
    mty.claimBatch(
      x(to_address),
      nft_ids,
      amount,
      nonce,
      gas_options,
    ));
}
