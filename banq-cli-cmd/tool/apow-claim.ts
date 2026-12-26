import { ethers, isCallException } from "ethers";
import APOW_ABI from "../../contract/abi/apow-abi.json" with { type: "json" };
import MTY_ABI from "../../contract/abi/mty-abi.json" with { type: "json" };

import type { RunVersion } from "../../arg/types.ts";
import { opt_contract_run } from "../../arg/opt-contract-run.ts";
import { type GasOptions, opt_gas } from "../../arg/opt-gas.ts";
import { opt_timeout } from "../../arg/opt-timeout.ts";
import { revert_reason_of } from "../../contract/revert-reason.ts";
import { pool_contract } from "../../contract/read/contracts.ts";
import { discover, resolve_arg_token } from "../../env/registry.ts";
import { addressOf as x } from "../../function/address.ts";
import { assert } from "../../function/assert.ts";
import { require_provider } from "../../function/provider.ts";
import { pow } from "../../pow/index.ts";
import type { BanqArgs } from "../../banq-cli/cli-args.ts";
import { wallet } from "../../wallet/index.ts";
import { BROADCAST, type CommandResult, failure } from "../types.ts";
import { fetch_owner } from "./fetch-owner.ts";
import { supplyData } from "./supply-data.ts";

export type ClaimContext = {
  signer: ethers.Signer;
  run: RunVersion;
  token: bigint;
  symbol: string;
  tx_origin: bigint;
  to_address: bigint;
  apow: ethers.Contract;
  mty: ethers.Contract;
};

export async function resolve_claim_context(
  args: BanqArgs,
  token_arg: { address: bigint; symbol: string },
  to: bigint,
): Promise<ClaimContext | CommandResult> {
  const { contract_run: run } = opt_contract_run(args);
  const { signer } = await wallet(args);
  const reg = await discover(require_provider(signer), run);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  assert(token > 0, `invalid token: ${symbol}`);
  const tx_origin = BigInt(await signer.getAddress());
  assert(tx_origin > 0, `invalid tx-origin: ${x(tx_origin)}`);
  const to_address = to ? to : tx_origin;
  assert(to_address > 0, `invalid to-address: ${x(to_address)}`);
  const apow = new ethers.Contract(x(token), APOW_ABI, signer);
  const owner_result = await fetch_owner(apow, symbol);
  if (Array.isArray(owner_result)) return owner_result;
  const { owner } = owner_result;
  const mty = new ethers.Contract(owner, MTY_ABI, signer);
  return { signer, run, token, symbol, tx_origin, to_address, apow, mty };
}

export async function claim_pool_of(context: ClaimContext) {
  const address = await context.mty.pool() as string;
  return pool_contract(context.signer, context.run, address);
}

export async function resolve_claim_nonce(
  run: RunVersion,
  pool: ethers.Contract,
  apow_target: string | import("ethers").Addressable,
  to_address: string,
  tx_origin: string,
  amount: bigint,
  timeout: number,
): Promise<bigint> {
  if (!pool) {
    return 0n;
  }
  const [difficulty, blockHash] = await Promise.all([
    pool.supplyDifficultyOf(apow_target, amount),
    pool.blockHash(),
  ]);
  if (!difficulty || !blockHash) {
    return 0n;
  }
  const [_, nonce] = await pow(
    supplyData(run, to_address, apow_target, amount),
    difficulty,
    {
      blockHash: Promise.resolve(blockHash),
      address: Promise.resolve(tx_origin),
    },
    timeout,
  );
  return nonce;
}

type WaitableTx = {
  wait(confirmations?: number, timeout?: number): Promise<unknown>;
};

export async function send_claim(
  args: BanqArgs,
  symbol: string,
  send: (gas_options: GasOptions) => Promise<WaitableTx | null | undefined>,
): Promise<CommandResult> {
  const gas_options = opt_gas(args);
  try {
    const tx = await send({
      ...gas_options,
      gasLimit: gas_options.gasLimit ?? 1e6,
    });
    await tx?.wait(1, opt_timeout(args));
  } catch (e) {
    if (isCallException(e)) {
      return [[symbol], [failure(revert_reason_of(e))]];
    }
    throw e;
  }
  return [[symbol], [BROADCAST]];
}
