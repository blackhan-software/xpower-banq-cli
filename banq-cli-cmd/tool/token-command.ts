import { parseUnits } from "ethers";

import { opt_contract_run } from "../../arg/opt-contract-run.ts";
import {
  pool_contract,
  token_contract,
} from "../../contract/read/contracts.ts";
import { discover, resolve_arg_token } from "../../env/registry.ts";
import { addressOf as x } from "../../function/address.ts";
import { require_provider } from "../../function/provider.ts";
import type { BanqArgs } from "../../banq-cli/cli-args.ts";
import { wallet } from "../../wallet/index.ts";

export async function prepare_token_command(
  args: BanqArgs,
  token_arg: { address: bigint; symbol: string },
  amount: number | string,
  pool: bigint,
) {
  const { contract_run: run } = opt_contract_run(args);
  const { signer, account } = await wallet(args);
  const reg = await discover(require_provider(signer), run);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  const TOKEN = token_contract(signer, x(token));
  const amount_text = typeof amount === "string" ? amount : `${amount}`;
  const value = parseUnits(amount_text, await TOKEN.decimals());
  const POOL = pool_contract(signer, run, x(pool));
  return { signer, account, token, symbol, value, TOKEN, POOL };
}
