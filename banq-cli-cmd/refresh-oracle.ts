import { AbiCoder, type ethers, Interface } from "ethers";
import { oracle_abi } from "../contract/abi/abis.ts";
import { oracle_contract } from "../contract/read/contracts.ts";
import {
  read_delayed_sample,
  refresh_key,
  REFRESH_SELECTOR,
} from "../contract/read/oracle.ts";
import { refresh_difficulty_of } from "../contract/read/pow.ts";

import { arg_token } from "../arg/arg-token.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_gas } from "../arg/opt-gas.ts";
import { opt_oracle } from "../arg/opt-oracle.ts";
import { opt_timeout } from "../arg/opt-timeout.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { addressOf as x } from "../function/address.ts";
import { require_provider } from "../function/provider.ts";
import { sleep } from "../function/sleep.ts";
import { wallet } from "../wallet/index.ts";
import {
  discover,
  resolve_arg_oracle,
  resolve_arg_token,
} from "../env/registry.ts";
import {
  BROADCAST,
  CommandFailure,
  type CommandResult,
  DRY_RUN,
  failure,
} from "./types.ts";
import { pow_send_calldata_receipt, send_tx_receipt } from "./tool/pow-tx.ts";
import { list_options } from "./tool/completions.ts";

/** Extra wait added to the contract's delayed window before retrying. */
export const DELAY_SAFETY_MARGIN_S = 5;
const MAX_REFRESH_ATTEMPTS = 3;

/**
 * Encode refresh calldata with a trailing uint256 nonce slot for PoW.
 */
export function refresh_calldata(source: string, target: string): string {
  const params = AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "uint256"],
    [source, target, 0n],
  );
  return REFRESH_SELECTOR + params.slice(2);
}

type RefreshTx = (opts: {
  to: string;
  signer: ethers.Signer;
  data: string;
  timeout: number;
  gas: object;
}) => Promise<ethers.TransactionReceipt | CommandFailure>;

type RefreshPowTx = (opts: {
  pool: ethers.Contract;
  signer: ethers.Signer;
  calldata: string;
  difficulty: bigint;
  timeout: number;
  gas: object;
}) => Promise<ethers.TransactionReceipt | CommandFailure>;

export type ExecuteRefreshOptions = {
  oracle: ethers.Contract;
  signer: ethers.Signer;
  source: string;
  target: string;
  wait: boolean;
  timeout: number;
  gas: object;
  sleep_ms?: (ms: number) => Promise<void>;
  send_tx?: RefreshTx;
  pow_send?: RefreshPowTx;
};

/**
 * Classify a refresh receipt as an armed (`Pending`) or executed (`Refresh`)
 * call.
 */
export function refresh_receipt_outcome(
  receipt: ethers.TransactionReceipt,
  iface: ethers.Interface,
  opts: { source: string; target: string; key: string },
): "refresh" | "pending" {
  const source = opts.source.toLowerCase();
  const target = opts.target.toLowerCase();
  const key = opts.key.toLowerCase();
  let pending = false;
  for (const log of receipt.logs ?? []) {
    let parsed;
    try {
      parsed = iface.parseLog(log);
    } catch {
      continue;
    }
    if (parsed === null) continue;
    if (parsed.name === "Refresh") {
      const args = parsed.args;
      const log_source = String(args.source ?? args[0]).toLowerCase();
      const log_target = String(args.target ?? args[1]).toLowerCase();
      if (log_source === source && log_target === target) return "refresh";
    } else if (parsed.name === "Pending") {
      const args = parsed.args;
      const log_key = String(args.key ?? args[0]).toLowerCase();
      if (log_key === key) pending = true;
    }
  }
  return pending ? "pending" : "refresh";
}

/**
 * Execute the two-step refresh flow, waiting through a pending window when
 * requested.
 *
 * @returns null on success, or the failure on failure
 */
export async function execute_refresh(
  opts: ExecuteRefreshOptions,
): Promise<CommandFailure | null> {
  const {
    oracle,
    signer,
    source,
    target,
    wait,
    timeout,
    gas,
  } = opts;
  const wait_ms = opts.sleep_ms ?? sleep;
  const send_tx = opts.send_tx ?? send_tx_receipt;
  const pow_send = opts.pow_send ?? pow_send_calldata_receipt;
  const key = refresh_key(source, target);
  const calldata = refresh_calldata(source, target);
  const iface = oracle.interface ?? new Interface(oracle_abi("v12a"));
  for (let attempt = 0; attempt < MAX_REFRESH_ATTEMPTS; attempt++) {
    const delayed = await read_delayed_sample(oracle, source, target);
    if (delayed.pending) {
      if (!wait) {
        return failure(`refresh pending; retry in ${delayed.delta}s`);
      }
      await wait_ms((delayed.delta + DELAY_SAFETY_MARGIN_S) * 1000);
      continue;
    }
    const difficulty = await refresh_difficulty_of(oracle);
    const result = difficulty > 0n
      ? await pow_send({
        pool: oracle,
        signer,
        calldata,
        difficulty,
        timeout,
        gas,
      })
      : await send_tx({
        to: oracle.target as string,
        signer,
        data: calldata,
        timeout,
        gas,
      });
    if (result instanceof CommandFailure) return result;
    const outcome = refresh_receipt_outcome(result, iface, {
      source,
      target,
      key,
    });
    if (outcome === "refresh") return null;
    if (!wait) {
      return failure("refresh armed; retry later");
    }
  }
  return failure("refresh still pending; retry later");
}

/**
 * refresh $SOURCE_TOKEN $TARGET_TOKEN [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options(["APOW", "XPOW"], ["--oracle", "-o", "--wait"]);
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
  const reason = await execute_refresh({
    oracle: ORACLE,
    signer,
    source: x(source),
    target: x(target),
    wait: Boolean(args.wait),
    timeout: opt_timeout(args),
    gas: opt_gas(args),
  });
  return [[src_symbol, tgt_symbol], [reason ?? BROADCAST]];
}
