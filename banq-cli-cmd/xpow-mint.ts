import { ethers, Interface, isCallException } from "ethers";
import XPOW_ABI from "../contract/abi/xpow-abi.json" with { type: "json" };

import { arg_token_by } from "../arg/arg-token-by.ts";
import { opt_batch_size } from "../arg/opt-batch-size.ts";
import { opt_contract_run } from "../arg/opt-contract-run.ts";
import { opt_gas } from "../arg/opt-gas.ts";
import { opt_timeout } from "../arg/opt-timeout.ts";

import { addressOf as x } from "../function/address.ts";
import { require_provider } from "../function/provider.ts";
import { assert } from "../function/assert.ts";
import { zip } from "../function/zip.ts";
import { wallet } from "../wallet/index.ts";
import { discover, resolve_arg_token } from "../env/registry.ts";

import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { BROADCAST, type CommandResult, DRY_RUN } from "./types.ts";
import { list_options } from "./tool/completions.ts";
import { emit_line, emit_record } from "./tool/stream-output.ts";
import { NonceBatch, type NonceData } from "./tool/nonce-batch.ts";

/**
 * xpow-mint [--options]
 *
 * @note Logs errors directly via `console.error` (instead of returning them in
 * result tuple), because this is a streaming command designed for the
 * `xpow-mine | xpow-mint` FIFO pipeline.
 */
export async function command(args: BanqArgs): Promise<CommandResult> {
  if (args.list_options) {
    list_options([], ["--batch-size", "-b"]);
  }
  const token_arg = arg_token_by(args, args.rest, "XPOW");
  const { batch_size } = opt_batch_size(args);
  if (!args.broadcast) {
    return [[token_arg.symbol, batch_size], [DRY_RUN]];
  }
  const { signer } = await wallet(args);
  const { contract_run: run } = opt_contract_run(args);
  const reg = await discover(require_provider(signer), run);
  const { address: token, symbol } = resolve_arg_token(token_arg, reg);
  assert(token > 0, `invalid token: ${symbol}`);
  await stream(args, token, batch_size, Deno.stdin.readable);
  return [[token_arg.symbol, batch_size], [BROADCAST]];
}

export type StreamDeps = ExecuteIO & {
  execute?: (
    args: BanqArgs,
    xpow: ethers.Contract,
    iface: Interface,
    group: NonceData[],
    io?: ExecuteIO,
  ) => Promise<void>;
  open?: () => Promise<{
    xpow: ethers.Contract;
    iface: Interface;
  }>;
  xpow?: ethers.Contract;
  iface?: Interface;
};

export async function stream(
  args: BanqArgs,
  token: bigint,
  batch_size: number,
  readable: ReadableStream<Uint8Array>,
  deps: StreamDeps = {},
) {
  const run = deps.execute ?? execute;
  let xpow = deps.xpow;
  let iface = deps.iface;
  if (!xpow || !iface) {
    if (deps.open) {
      const opened = await deps.open();
      xpow = xpow ?? opened.xpow;
      iface = iface ?? opened.iface;
    } else if (deps.execute) {
      xpow = xpow ?? ({} as ethers.Contract);
      iface = iface ?? ({} as Interface);
    } else {
      const { signer } = await wallet(args);
      xpow = new ethers.Contract(
        x(token),
        XPOW_ABI,
        signer,
      );
      iface = new Interface(XPOW_ABI);
    }
  }
  const reader = readable.pipeThrough(
    new TextDecoderStream(),
  );
  const nonce_batch = new NonceBatch(batch_size);
  const consume = async (line: string) => {
    const data = try_parse(line);
    if (!data) return;
    const group = nonce_batch.push(data);
    if (group) {
      await run(args, xpow, iface, group, deps);
    }
  };
  let buffer = "";
  for await (const chunk of reader) {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      await consume(line);
      newline = buffer.indexOf("\n");
    }
  }
  if (buffer.length > 0) {
    await consume(buffer);
  }
  const rest = nonce_batch.flush();
  if (rest.length) {
    await run(args, xpow, iface, rest, deps);
  }
}
export type ExecuteIO = {
  log?: (args: BanqArgs, group: NonceData[], nonces: string[]) => void;
  error?: (line: string) => void;
};

export async function execute(
  args: BanqArgs,
  xpow: ethers.Contract,
  iface: Interface,
  group: NonceData[],
  io: ExecuteIO = {},
) {
  const error = io.error ?? console.error;
  const { to, block_hash } = group[0];
  const nonces = group.map((data) => data.nonce);
  try {
    const tx = group.length > 1
      ? await xpow.mintBatch(to, block_hash, nonces, opt_gas(args))
      : await xpow.mint(to, block_hash, nonces[0], opt_gas(args));
    await tx.wait(1, opt_timeout(args));
  } catch (e) {
    if (isCallException(e) && e.data) {
      error(JSON.stringify(iface.parseError(e.data)));
    } else {
      error(JSON.stringify(e));
    }
    return;
  }
  (io.log ?? log)(args, group, nonces);
}
function log(
  args: BanqArgs,
  group: NonceData[],
  nonces: string[],
) {
  const hashes = group.map((data) => data.hash);
  const amount = group.reduce((sum, data) => sum + data.amount, 0);
  const { to, interval, block_hash, now } = group[0];
  if (args.json) {
    emit_record({
      amount,
      nonces,
      to,
      interval,
      block_hash,
      hashes,
      now,
    });
  } else {
    emit_line(
      `[ ⚡ ] ${
        zip([
          ["amount", amount],
          ["nonces", nonces.join(",")],
          ["to", to],
          ["interval", interval],
          ["block-hash", block_hash],
          ["now", now],
        ])
      }`,
    );
  }
}
function try_parse(line: string): NonceData | null {
  try {
    return JSON.parse(line.trim());
  } catch {
    return null;
  }
}
