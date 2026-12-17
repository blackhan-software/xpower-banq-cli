import { ethers, hexlify } from "ethers";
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
import { emit_line, emit_record } from "./tool/stream-output.ts";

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
  const { block_hash, interval } = await blockHashOf(xpow, 5);
  assert(block_hash > 0, `invalid block-hash: ${block_hash}`);
  assert(interval > 0, `invalid interval: ${interval}`);
  const hasher = await new Miner().init(
    token,
    bito,
    block_hash,
    nonce_length,
  );
  assert(
    typeof hasher === "function",
  );
  const anchor = largeRandom(nonce_length);
  for (let i = 0n, j = 1n; true; i += 1n, j += 1n) {
    const lhs_nonce = anchor + 65536n * i;
    const rhs_nonce = anchor + 65536n * j;
    hasher({
      callback: (nonce, zeros, hash) => {
        const now = new Date();
        if (args.json) {
          emit_record({
            amount: amount_of(zeros),
            nonce: hex(nonce),
            to: x(bito),
            interval: Number(interval),
            block_hash,
            hash: hexlify(hash),
            now: now.toISOString(),
          });
        } else {
          emit_line(
            `[ ⚡ ] ${
              zip([
                ["amount", amount_of(zeros)],
                ["nonce", hex(nonce)],
                ["to", y(bito)],
                ["interval", Number(interval)],
                ["block-hash", hex(block_hash, 64, 4)],
                ["hash", hex(hexlify(hash), 64, 8)],
                ["now", now.toISOString()],
              ])
            }`,
          );
        }
      },
      range: [lhs_nonce, rhs_nonce - 1n],
      zeros: pow_level,
    });
  }
}
async function blockHashOf(
  xpow: ethers.Contract,
  attempts: number,
  ms = 1000,
) {
  for (let i = 0; i < attempts; i++) {
    // delay by an exponential backoff
    await sleep(
      (2 ** i - 1) * ms,
    );
    // get current-interval from contract
    const interval = await xpow.currentInterval().catch((e: unknown) => {
      console.error(e);
      return null;
    });
    if (!interval || interval != Miner.interval() || !BigInt(interval)) {
      continue;
    }
    // get block-hash for current-interval
    const block_hash = await xpow.blockHashOf(interval).catch(
      (e: unknown) => {
        console.error(e);
        return null;
      },
    );
    if (!block_hash || !BigInt(block_hash)) {
      continue;
    }
    return { block_hash, interval };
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
