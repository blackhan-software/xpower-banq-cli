import { ethers } from "ethers";

import { arg_token } from "../arg/arg-token.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_mode } from "../arg/opt-mode.ts";
import { opt_pool } from "../arg/opt-pool.ts";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import {
  type HolderTargetFailure,
  resolve_holder_target,
} from "../banq-idx/holders/target.ts";
import { pool_contract, token_contract } from "../contract/read/contracts.ts";
import { discover, resolve_arg_token } from "../env/registry.ts";
import { addressOf as x } from "../function/address.ts";
import { require_provider } from "../function/provider.ts";
import { wallet } from "../wallet/index.ts";
import { type CommandResult, DRY_RUN } from "./types.ts";
import { list_options } from "./tool/completions.ts";
import { run_holder_index } from "../banq-idx/holders/run.ts";
import { my } from "./tool/position-of.ts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

/**
 * holders $TOKEN --mode={supply,borrow} [--pool=P000] [--options]
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options(
      ["APOW", "XPOW"],
      [
        "--mode=supply",
        "--mode=borrow",
        "-M",
        "--pool",
        "-p",
        "--limit",
        "-n",
        "--page",
        "-#",
        "--wrapped",
        "--json",
        "-j",
      ],
    );
  }
  const token_arg = arg_token(args, args.rest);
  const { address: pool } = opt_pool(args);
  const { mode } = opt_mode(args);
  const wrapped = args.wrapped === true;
  if (wrapped && mode !== "supply") {
    throw new ArgumentError(
      "--wrapped is only supported with --mode=supply",
    );
  }
  const limit = holder_limit(args.limit);
  const page = holder_page(args.page);
  if (!args.broadcast) {
    return [[
      my(token_arg.symbol, mode),
      JSON.stringify({ page, limit, wrapped }),
    ], [DRY_RUN]];
  }
  const { contract_run: run } = opt_contract_run(args);
  const { signer } = await wallet(args, true);
  const provider = require_provider(signer);
  const reg = await discover(provider, run);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  const POOL = pool_contract(signer, run, x(pool));
  const raw_position = mode === "supply"
    ? await POOL.supplyOf(x(token)) as string
    : await POOL.borrowOf(x(token)) as string;
  const position_address = ethers.getAddress(String(raw_position));
  const target_result = await resolve_holder_target({
    provider,
    run,
    pool: POOL,
    token,
    wrapped,
    symbol,
    position_address,
  });
  if (!target_result.ok) {
    throw holder_target_error(target_result.failure);
  }
  const target = target_result.target;
  const token_decimals = Number(
    await token_contract(provider, x(token)).decimals() as bigint,
  );
  const decimals = target.wrapper?.decimals ?? token_decimals;
  const chain_id = Number((await provider.getNetwork()).chainId);
  const snapshot = await run_holder_index({
    provider,
    chain_id,
    address: target.address,
    timeout_ms: args.timeout,
  });
  const holders = snapshot.holders ?? [];
  const offset = (page - 1) * limit;
  const rows = holders.slice(offset, offset + limit).map((holder) => ({
    address: holder.address,
    raw: holder.quantity.toString(),
    value: ethers.formatUnits(holder.quantity, decimals),
  }));
  const total_supplied = snapshot.total_supplied === null ? null : {
    raw: snapshot.total_supplied,
    value: ethers.formatUnits(BigInt(snapshot.total_supplied), decimals),
  };
  const data = {
    chain_id,
    run,
    pool: pool.toString(),
    token: symbol,
    token_address: hex(token),
    mode,
    wrapped,
    contract: target.address,
    status: snapshot.status,
    page,
    limit,
    total_supplied,
    holders: rows,
  };
  if (args.json) {
    return [[my(symbol, mode)], [JSON.stringify(data)]];
  }
  const lines = rows.map((row, i) =>
    `${offset + i + 1}. ${row.address} ${row.value}`
  );
  return [[my(symbol, mode)], [lines.join("\n")]];
}

function hex(address: bigint): string {
  return x(address);
}

function holder_limit(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_LIMIT;
  if (
    typeof value !== "number" || !Number.isInteger(value) || value < 1 ||
    value > MAX_LIMIT
  ) {
    throw new ArgumentError(
      `invalid limit: ${value} (expected 1..${MAX_LIMIT})`,
    );
  }
  return value;
}

function holder_page(value: unknown): number {
  if (value === undefined || value === null) return 1;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new ArgumentError(`invalid page: ${value}`);
  }
  return value;
}

function holder_target_error(failure: HolderTargetFailure): ArgumentError {
  if (failure.reason === "wrapper_asset_mismatch") {
    return new ArgumentError(
      `wrapper ${failure.wrapper} asset ${failure.asset} does not match position ${failure.position}`,
    );
  }
  if (failure.reason === "wrapper_missing") {
    return new ArgumentError(`no wrapper for ${failure.symbol}`);
  }
  if (failure.reason === "wrapper_invalid_address") {
    return new ArgumentError(`invalid wrapper address for ${failure.symbol}`);
  }
  return new ArgumentError(`wrapper unavailable for ${failure.symbol}`);
}
