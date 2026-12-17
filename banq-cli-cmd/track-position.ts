import { ethers, isAddress, isCallException } from "ethers";
import { pool_abi, position_abi } from "../contract/abi/abis.ts";

import { arg_token } from "../arg/arg-token.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_mode } from "../arg/opt-mode.ts";
import { opt_pool } from "../arg/opt-pool.ts";
import { opt_watch } from "../arg/opt-watch.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { addressOf as x } from "../function/address.ts";
import { assert } from "../function/assert.ts";
import { uuidv5 } from "../function/uuidv5.ts";
import { wallet } from "../wallet/index.ts";
import { discover_pools, resolve_arg_token } from "../env/registry.ts";
import type { Argument } from "./types.ts";
import { BROADCAST, type CommandResult, DRY_RUN, failure } from "./types.ts";

import { blockRange } from "../function/block-range.ts";
import { blockSearch } from "../contract/scan/block-search.ts";
import { list_options } from "./tool/completions.ts";
import { emit_record } from "./tool/stream-output.ts";
import { my, positionOf } from "./tool/position-of.ts";

/**
 * track-position $TOKEN --mode={supply,borrow} [--watch|--watch=<RANGE>] [--options]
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
        "--watch=",
        "--watch",
        "-w",
      ],
    );
  }
  const [watch, range] = opt_watch(args);
  if (watch && range && range[1] === Infinity) {
    return await execute_watch_all(args, range[0]);
  }
  if (watch && range) {
    return await execute_watch_in(args, range);
  }
  if (watch) {
    return await execute_watch(args);
  } else {
    return await execute(args);
  }
}
async function execute_watch_all(
  args: BanqArgs,
  dlt: number,
): Promise<CommandResult> {
  const token_arg = arg_token(args, args.rest);
  const { address: pool, name: pool_name } = opt_pool(args);
  const { mode } = opt_mode(args);
  if (!args.broadcast) {
    return [[my(token_arg.symbol, mode), JSON.stringify([dlt, Infinity])], [
      DRY_RUN,
    ]];
  }
  const { contract_run: run } = opt_contract_run(args);
  const { signer } = await wallet(args, true);
  const reg = await discover_pools(signer.provider!, run, [pool_name]);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  ///
  /// track-position $TOKEN --watch=DLT@ALL
  ///
  const POOL = new ethers.Contract(x(pool), pool_abi(run), signer);
  const error_args = [my(symbol, mode), JSON.stringify([dlt, Infinity])];
  const result = await resolve_position(POOL, token, mode, error_args);
  if (Array.isArray(result)) return result;
  const POSITION = new ethers.Contract(
    result.position,
    position_abi(run),
    signer,
  );
  const decimals = await POSITION.decimals();
  assert(decimals > 0n, "invalid decimals");
  const provider = signer.provider;
  assert(provider, "missing provider");
  const deploy_block = await blockSearch(provider, result.position);
  const block_number = await provider.getBlockNumber();
  for (
    let cursor = deploy_block;
    cursor <= block_number;
    cursor += dlt
  ) {
    const chunk_end = Math.min(cursor + dlt - 1, block_number);
    const event_logs = await POSITION.queryFilter(
      "Transfer",
      cursor,
      chunk_end,
    );
    for (const ev_log of event_logs as ethers.EventLog[]) {
      const [from, to] = ev_log.args ?? [x(0n), x(0n)];
      emit_record({
        id: uuidv5(JSON.stringify(ev_log)),
        filter: "Transfer",
        from: x(from),
        to: x(to),
        value: ev_log.args?.[2] ?? 0n,
        unit: 10n ** decimals,
        symbol,
        token: x(token),
        mode,
        log: ev_log,
      });
    }
  }
  return [
    [my(symbol, mode), JSON.stringify([dlt, Infinity])],
    [BROADCAST],
  ];
}
async function execute_watch_in(
  args: BanqArgs,
  range: [number, number?],
): Promise<CommandResult> {
  const token_arg = arg_token(args, args.rest);
  const { address: pool, name: pool_name } = opt_pool(args);
  const { mode } = opt_mode(args);
  if (!args.broadcast) {
    return [[my(token_arg.symbol, mode), JSON.stringify(range)], [DRY_RUN]];
  }
  const { contract_run: run } = opt_contract_run(args);
  const { signer } = await wallet(args, true);
  const reg = await discover_pools(signer.provider!, run, [pool_name]);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  ///
  /// track-position $TOKEN --watch=DLT or --watch=DLT@IDX
  ///
  const POOL = new ethers.Contract(x(pool), pool_abi(run), signer);
  const error_args = [my(symbol, mode), JSON.stringify(range)];
  const result = await resolve_position(POOL, token, mode, error_args);
  if (Array.isArray(result)) return result;
  const POSITION = new ethers.Contract(
    result.position,
    position_abi(run),
    signer,
  );
  const decimals = await POSITION.decimals();
  assert(decimals > 0n, "invalid decimals");
  const provider = signer.provider;
  assert(provider, "missing provider");
  const block_number = await provider.getBlockNumber();
  const [lhs_block, rhs_block] = blockRange(block_number, range);
  const event_logs = await POSITION.queryFilter(
    "Transfer",
    lhs_block,
    rhs_block,
  );
  for (const ev_log of event_logs as ethers.EventLog[]) {
    const [from, to] = ev_log.args ?? [x(0n), x(0n)];
    emit_record({
      id: uuidv5(JSON.stringify(ev_log)),
      filter: "Transfer",
      from: x(from),
      to: x(to),
      value: ev_log.args?.[2] ?? 0n,
      unit: 10n ** decimals,
      symbol,
      token: x(token),
      mode,
      log: ev_log,
    });
  }
  return [
    [my(symbol, mode), JSON.stringify(range)],
    [BROADCAST],
  ];
}
async function execute_watch(
  args: BanqArgs,
): Promise<CommandResult> {
  const token_arg = arg_token(args, args.rest);
  const { address: pool, name: pool_name } = opt_pool(args);
  const { mode } = opt_mode(args);
  if (!args.broadcast) {
    return [[my(token_arg.symbol, mode), true], [DRY_RUN]];
  }
  const { contract_run: run } = opt_contract_run(args);
  const { signer } = await wallet(args, true);
  const reg = await discover_pools(signer.provider!, run, [pool_name]);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  ///
  /// track-position $TOKEN --watch
  ///
  const POOL = new ethers.Contract(x(pool), pool_abi(run), signer);
  const error_args = [my(symbol, mode), true];
  const result = await resolve_position(POOL, token, mode, error_args);
  if (Array.isArray(result)) return result;
  const POSITION = new ethers.Contract(
    result.position,
    position_abi(run),
    signer,
  );
  const decimals = await POSITION.decimals();
  assert(decimals > 0n, "invalid decimals");
  const provider = signer.provider;
  assert(provider, "missing provider");
  return await new Promise((_, reject) => {
    provider.on("error", reject);
    POSITION.on("Transfer", (
      from,
      to,
      value,
      ev,
    ) => {
      try {
        emit_record({
          id: uuidv5(JSON.stringify(ev)),
          filter: "Transfer",
          from: x(from),
          to: x(to),
          value,
          unit: 10n ** decimals,
          symbol,
          token: x(token),
          mode,
          log: ev.log,
        });
      } catch (e) {
        console.error(e);
      }
    });
  });
}
async function execute(
  args: BanqArgs,
): Promise<CommandResult> {
  const token_arg = arg_token(args, args.rest);
  const { address: pool, name: pool_name } = opt_pool(args);
  const { mode } = opt_mode(args);
  if (!args.broadcast) {
    return [[my(token_arg.symbol, mode), false], [DRY_RUN]];
  }
  const { signer } = await wallet(args);
  ///
  /// track-position $TOKEN
  ///
  const { contract_run: run } = opt_contract_run(args);
  const reg = await discover_pools(signer.provider!, run, [pool_name]);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  const POOL = new ethers.Contract(x(pool), pool_abi(run), signer);
  const error_args = [my(symbol, mode), false];
  const result = await resolve_position(POOL, token, mode, error_args);
  if (Array.isArray(result)) return result;
  const POSITION = new ethers.Contract(
    result.position,
    position_abi(run),
    signer,
  );
  try {
    assert(!POSITION.track); // no-op!
  } catch (e) {
    if (isCallException(e)) {
      return [[my(symbol, mode)], [failure(e.reason ?? e.shortMessage)]];
    }
    throw e;
  }
  return [
    [my(symbol, mode), false],
    [BROADCAST],
  ];
}
async function resolve_position(
  POOL: ethers.Contract,
  token: bigint,
  mode: string,
  error_args: Argument[],
): Promise<{ position: string } | CommandResult> {
  try {
    const position = await positionOf(
      POOL,
      token,
      mode as "supply" | "borrow",
    );
    assert(isAddress(position), "invalid address");
    return { position: position as string };
  } catch (e) {
    return [error_args, [failure((e as Error).message)]];
  }
}
