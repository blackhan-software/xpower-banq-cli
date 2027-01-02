import { ethers, hexlify } from "ethers";
import type { IHasher } from "@blackhan-software/wasm-miner";
import crypto from "node:crypto";
import XPOW_ABI from "../contract/abi/xpow-abi.json" with { type: "json" };

import { arg_token_by } from "../arg/arg-token-by.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_nonce_length } from "../arg/opt-nonce-length.ts";
import { opt_pow_level } from "../arg/opt-pow-level.ts";
import { opt_to } from "../arg/opt-to.ts";

import { abbressOf as y, addressOf as x } from "../function/address.ts";
import { require_provider } from "../function/provider.ts";
import { assert } from "../function/assert.ts";
import { hex } from "../function/hex.ts";
import { sleep } from "../function/sleep.ts";
import { zip } from "../function/zip.ts";
import { amount_of } from "../pow/amount.ts";
import { Miner } from "../pow/miner.ts";
import { wallet } from "../wallet/index.ts";
import { discover, resolve_arg_token } from "../env/registry.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { type CommandResult, DRY_RUN } from "./types.ts";
import { list_options } from "./tool/completions.ts";
import {
  emit_line as write_line,
  emit_record as write_record,
} from "./tool/stream-output.ts";

const WINDOW = 65536n;
const BACKOFF_MS = 1000;

type HasherOptions = NonNullable<Parameters<IHasher["reduce"]>[1]>;
export type MinerHasher = (options: HasherOptions) => unknown;
export type BlockHashInfo = {
  block_hash?: string;
  interval?: bigint;
};

export type MineLoopOptions = {
  token: bigint;
  address: bigint;
  pow_level: number;
  nonce_length: number;
  json: boolean;
  fetch_block_hash: () => Promise<BlockHashInfo>;
  init_hasher?: (opts: {
    token: bigint;
    address: bigint;
    block_hash: string;
    nonce_length: number;
    interval: bigint;
  }) => Promise<MinerHasher>;
  now?: () => Date;
  sleep_ms?: (ms: number) => Promise<void>;
  random_anchor?: (nonce_length: number) => bigint;
  emit_record?: (record: Record<string, unknown>) => void;
  emit_line?: (line: string) => void;
  on_error?: (e: unknown) => void;
  max_intervals?: number;
  should_stop?: () => boolean;
};

/**
 * xpow-mine [$XPOW] [--options]
 *
 * @note Logs errors directly via `console.error` (instead of returning them in
 * the result tuple) because this is a long-running streaming command designed
 * for the `xpow-mine | xpow-mint` FIFO pipeline — it must survive transient
 * errors and continue producing output.
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options(["XPOW"]);
  }
  const token_arg = arg_token_by(args, args.rest, "XPOW");
  const { pow_level: pow_level } = opt_pow_level(args);
  assert(pow_level > 0, `invalid pow-level: ${pow_level}`);
  const { nonce_length } = opt_nonce_length(args);
  assert(nonce_length > 0, `invalid nonce-length: ${nonce_length}`);
  const { address: to } = opt_to(args);
  if (!args.broadcast) {
    return [[token_arg.symbol, pow_level, nonce_length, x(to)], [DRY_RUN]];
  }
  const { signer } = await wallet(args);
  const { contract_run: run } = opt_contract_run(args);
  const reg = await discover(require_provider(signer), run);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  assert(token > 0, `invalid token: ${symbol}`);
  const bito = to ? to : BigInt(await signer.getAddress());
  assert(bito > 0, `invalid address: ${x(bito)}`);
  const xpow = new ethers.Contract(
    x(token),
    XPOW_ABI,
    signer,
  );
  await mine_loop({
    token,
    address: bito,
    pow_level,
    nonce_length,
    json: Boolean(args.json),
    fetch_block_hash: () =>
      blockHashOf(xpow, 5, 1000, { on_error: console.error }),
  });
  return [[], []];
}

/**
 * Mine bounded nonce windows for each PoW interval, refetching the interval's
 * block hash when the hour rolls over or the interval expires.
 */
export async function mine_loop(opts: MineLoopOptions): Promise<void> {
  const now = opts.now ?? (() => new Date());
  const wait = opts.sleep_ms ?? sleep;
  const init_hasher = opts.init_hasher ??
    (async ({ token, address, block_hash, nonce_length }) =>
      (await new Miner().init(
        token,
        address,
        block_hash,
        nonce_length,
      )) as MinerHasher);
  const anchor_of = opts.random_anchor ?? largeRandom;
  const emit_record = opts.emit_record ?? write_record;
  const emit_line = opts.emit_line ?? write_line;
  const report = opts.on_error ?? console.error;

  let completed = 0;
  let failures = 0;
  while (!opts.should_stop?.()) {
    let info: BlockHashInfo;
    try {
      info = await opts.fetch_block_hash();
    } catch (e) {
      report(e);
      failures++;
      await wait((2 ** Math.min(failures, 5) - 1) * BACKOFF_MS);
      continue;
    }
    if (
      !info.block_hash || !info.interval ||
      BigInt(info.block_hash) === 0n || BigInt(info.interval) === 0n
    ) {
      failures++;
      report(new Error("invalid block-hash or interval"));
      await wait((2 ** Math.min(failures, 5) - 1) * BACKOFF_MS);
      continue;
    }
    failures = 0;
    const block_hash = String(info.block_hash);
    const interval = BigInt(info.interval);
    const started_at = now();
    let hasher: MinerHasher;
    try {
      hasher = await init_hasher({
        token: opts.token,
        address: opts.address,
        block_hash,
        nonce_length: opts.nonce_length,
        interval,
      });
    } catch (e) {
      report(e);
      failures++;
      await wait((2 ** Math.min(failures, 5) - 1) * BACKOFF_MS);
      continue;
    }
    const anchor = anchor_of(opts.nonce_length);
    for (let i = 0n; !opts.should_stop?.(); i++) {
      const before = now();
      if (
        Miner.interval(before) !== interval ||
        Miner.expired(started_at, before)
      ) {
        break;
      }
      const lhs_nonce = anchor + WINDOW * i;
      const rhs_nonce = anchor + WINDOW * (i + 1n);
      hasher({
        callback: (nonce, zeros, hash) => {
          const moment = now();
          if (
            Miner.interval(moment) !== interval ||
            Miner.expired(started_at, moment)
          ) {
            return;
          }
          if (opts.json) {
            emit_record({
              amount: amount_of(zeros),
              nonce: hex(nonce),
              to: x(opts.address),
              interval: Number(interval),
              block_hash,
              hash: hexlify(hash),
              now: moment.toISOString(),
            });
          } else {
            emit_line(
              `[ ⚡ ] ${
                zip([
                  ["amount", amount_of(zeros)],
                  ["nonce", hex(nonce)],
                  ["to", y(opts.address)],
                  ["interval", Number(interval)],
                  ["block-hash", hex(block_hash, 64, 4)],
                  ["hash", hex(hexlify(hash), 64, 8)],
                  ["now", moment.toISOString()],
                ])
              }`,
            );
          }
        },
        range: [lhs_nonce, rhs_nonce - 1n],
        zeros: opts.pow_level,
      });
    }
    completed++;
    if (opts.max_intervals !== undefined && completed >= opts.max_intervals) {
      return;
    }
  }
}

export async function blockHashOf(
  xpow: ethers.Contract,
  attempts: number,
  ms = 1000,
  deps: {
    now?: () => Date;
    sleep?: (ms: number) => Promise<void>;
    on_error?: (e: unknown) => void;
  } = {},
): Promise<BlockHashInfo> {
  const now = deps.now ?? (() => new Date());
  const wait = deps.sleep ?? sleep;
  const report = deps.on_error ?? ((e: unknown) => console.error(e));
  for (let i = 0; i < attempts; i++) {
    // delay by an exponential backoff
    await wait(
      (2 ** i - 1) * ms,
    );
    // get current-interval from contract
    const interval = await xpow.currentInterval().catch((e: unknown) => {
      report(e);
      return null;
    });
    if (
      !interval || BigInt(interval) !== Miner.interval(now()) ||
      !BigInt(interval)
    ) {
      continue;
    }
    // get block-hash for current-interval
    const block_hash = await xpow.blockHashOf(interval).catch(
      (e: unknown) => {
        report(e);
        return null;
      },
    );
    if (!block_hash || !BigInt(block_hash)) {
      continue;
    }
    return { block_hash, interval: BigInt(interval) };
  }
  return { block_hash: undefined, interval: undefined };
}

function largeRandom(length: number): bigint {
  while (true) {
    const bytes = crypto.randomBytes(length);
    if (bytes[0] > 15) {
      return BigInt("0x" + bytes.toString("hex"));
    }
  }
}
