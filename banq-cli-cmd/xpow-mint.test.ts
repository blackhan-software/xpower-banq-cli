import { assertEquals, assertRejects } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { cli_next } from "../banq-cli/cli-router.ts";
import { call_exception } from "../test/call-exception.ts";
import { execute, stream } from "./xpow-mint.ts";
import type { NonceData } from "./tool/nonce-batch.ts";

const OPTS = {
  permissions: { env: true },
};
/**
 * @group positive tests
 */
Deno.test("banq [xpow-mint]", OPTS, async () => {
  const args = { rest: ["xpow-mint"] };
  const call = ["xpow-mint", ["XPOW", 1], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq [xpow-mint, XPOW]", OPTS, async () => {
  const args = { rest: ["xpow-mint", "XPOW"] };
  const call = ["xpow-mint", ["XPOW", 1], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq [xpow-mint, --batch-size=4]", OPTS, async () => {
  const args = { batch_size: 4, rest: ["xpow-mint", "XPOW"] };
  const call = ["xpow-mint", ["XPOW", 4], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
/**
 * @group positive tests — json flag
 */
Deno.test("banq --json [xpow-mint]", OPTS, async () => {
  const args = { json: true, rest: ["xpow-mint"] };
  const call = ["xpow-mint", ["XPOW", 1], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
/**
 * @group negative tests
 */
Deno.test("banq [xpow-mint, ABCD]", OPTS, () => {
  const args = { rest: ["xpow-mint", "ABCD"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid token: ABCD",
  );
});
Deno.test("banq [xpow-mint, --batch-size=0]", OPTS, () => {
  const args = { batch_size: 0, rest: ["xpow-mint"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid batch-size: 0",
  );
});
Deno.test("banq [xpow-mint, --batch-size=-1]", OPTS, () => {
  const args = { batch_size: -1, rest: ["xpow-mint"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid batch-size: -1",
  );
});
/**
 * @group broadcast receipt handling
 */
const NONCE: NonceData = {
  amount: 1,
  block_hash: "0x" + "00".repeat(32),
  hash: "0x" + "11".repeat(32),
  interval: 10,
  nonce: "0x1",
  now: "2027-01-01T00:00:00.000Z",
  to: "0x0000000000000000000000000000000000000001",
};
Deno.test("xpow-mint: logs only after receipt wait resolves", async () => {
  let started!: () => void;
  const wait_started = new Promise<void>((resolve) => {
    started = resolve;
  });
  let finish!: () => void;
  const wait_done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const waited: [number | undefined, number | undefined][] = [];
  const xpow = {
    mint: () =>
      Promise.resolve({
        wait: (confirmations?: number, timeout?: number) => {
          waited.push([confirmations, timeout]);
          started();
          return wait_done;
        },
      }),
  };
  const logs: string[][] = [];
  const errors: string[] = [];
  const args = { broadcast: true, timeout: 4321 };
  const pending = execute(
    args as BanqArgs,
    xpow as never,
    {} as never,
    [NONCE],
    {
      log: (_args, _group, nonces) => logs.push(nonces),
      error: (line) => errors.push(line),
    },
  );
  await wait_started;
  assertEquals(logs, []);
  assertEquals(waited, [[1, 4321]]);
  finish();
  await pending;
  assertEquals(errors, []);
  assertEquals(logs, [["0x1"]]);
});
Deno.test("xpow-mint: failed receipt wait logs error without success", async () => {
  const xpow = {
    mint: () =>
      Promise.resolve({
        wait: () => Promise.reject(call_exception("receipt reverted")),
      }),
  };
  const logs: string[][] = [];
  const errors: string[] = [];
  const args = { broadcast: true, timeout: 4321 };
  await execute(
    args as BanqArgs,
    xpow as never,
    { parseError: () => ({ message: "receipt reverted" }) } as never,
    [NONCE],
    {
      log: (_args, _group, nonces) => logs.push(nonces),
      error: (line) => errors.push(line),
    },
  );
  assertEquals(logs, []);
  assertEquals(errors.length, 1);
});

function readable_of(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(controller) {
      if (bytes.length > 0) controller.enqueue(bytes);
      controller.close();
    },
  });
}

function nonce_line(index: number): string {
  return JSON.stringify({
    ...NONCE,
    nonce: `0x${index}`,
  });
}

Deno.test("xpow-mint: closed ReadableStream resolves without lock error", async () => {
  let calls = 0;
  const closed = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.close();
    },
  });
  await stream(
    { broadcast: true } as BanqArgs,
    1n,
    1,
    closed,
    {
      execute: () => {
        calls++;
        return Promise.resolve();
      },
    },
  );
  assertEquals(calls, 0);
});

Deno.test("xpow-mint: multiple lines and EOF flush pending group once", async () => {
  const groups: string[][] = [];
  await stream(
    { broadcast: true } as BanqArgs,
    1n,
    4,
    readable_of([nonce_line(1), nonce_line(2), nonce_line(3)].join("\n")),
    {
      execute: (_args, _xpow, _iface, group) => {
        groups.push(group.map((item) => item.nonce));
        return Promise.resolve();
      },
    },
  );
  assertEquals(groups, [["0x1", "0x2", "0x3"]]);
});

Deno.test("xpow-mint: full batches then EOF flush without re-entry", async () => {
  const groups: string[][] = [];
  await stream(
    { broadcast: true } as BanqArgs,
    1n,
    2,
    readable_of(
      [nonce_line(1), nonce_line(2), nonce_line(3), nonce_line(4)]
        .join("\n") + "\n",
    ),
    {
      execute: (_args, _xpow, _iface, group) => {
        groups.push(group.map((item) => item.nonce));
        return Promise.resolve();
      },
    },
  );
  assertEquals(groups, [["0x1", "0x2"], ["0x3", "0x4"]]);
});
