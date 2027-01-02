import { assertEquals, assertRejects } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { cli_next } from "../banq-cli/cli-router.ts";
import { addressOf as x } from "../function/address.ts";
import { Miner } from "../pow/miner.ts";
import { blockHashOf, mine_loop } from "./xpow-mine.ts";

const OPTS = {
  permissions: { env: true },
};
/**
 * @group positive tests
 */
Deno.test("banq [xpow-mine]", OPTS, async () => {
  const args = { rest: ["xpow-mine"] };
  const call = ["xpow-mine", ["XPOW", 8, 8, x(0n)], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test(
  "banq [xpow-mine, XPOW, to=0x0..0, pow-level=1, nonce-length=8]",
  OPTS,
  async () => {
    const args = {
      to: 0n,
      pow_level: 1,
      nonce_length: 8,
      rest: ["xpow-mine", "XPOW"],
    };
    const call = [
      "xpow-mine",
      ["XPOW", 1, 8, "0x0000000000000000000000000000000000000000"],
      [false],
    ];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
Deno.test(
  "banq [xpow-mine, to=0x0..1, pow-level=64, nonce-length=16]",
  OPTS,
  async () => {
    const args = {
      to: 1n,
      pow_level: 64,
      nonce_length: 16,
      rest: ["xpow-mine", "XPOW"],
    };
    const call = [
      "xpow-mine",
      ["XPOW", 64, 16, "0x0000000000000000000000000000000000000001"],
      [false],
    ];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
/**
 * @group positive tests — json flag
 */
Deno.test("banq --json [xpow-mine]", OPTS, async () => {
  const args = { json: true, rest: ["xpow-mine"] };
  const call = ["xpow-mine", ["XPOW", 8, 8, x(0n)], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test(
  "banq --json [xpow-mine, XPOW, pow-level=1, nonce-length=8]",
  OPTS,
  async () => {
    const args = {
      json: true,
      to: 0n,
      pow_level: 1,
      nonce_length: 8,
      rest: ["xpow-mine", "XPOW"],
    };
    const call = [
      "xpow-mine",
      ["XPOW", 1, 8, "0x0000000000000000000000000000000000000000"],
      [false],
    ];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
/**
 * @group negative tests
 */
Deno.test("banq [xpow-mine, pow-level=65]", OPTS, () => {
  const args = { pow_level: 65, rest: ["xpow-mine"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid pow-level: 65",
  );
});
Deno.test("banq [xpow-mine, to=-1]", OPTS, () => {
  const args = { to: -1n, rest: ["xpow-mine"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid address: -1",
  );
});
Deno.test("banq [xpow-mine, nonce-length=-1]", OPTS, () => {
  const args = { nonce_length: -1, rest: ["xpow-mine"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid nonce-length: -1",
  );
});
Deno.test("banq [xpow-mine, ABCD]", OPTS, () => {
  const args = { rest: ["xpow-mine", "ABCD"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid token: ABCD",
  );
});

const HOUR_MS = 3_600_000;
const HASH = new Uint8Array(32).fill(1);

function fake_hasher(
  on_window: (call: number) => void,
): (options: {
  callback?: (
    nonce: bigint,
    zeros: number,
    hash: Uint8Array,
  ) => void;
  range?: [bigint, bigint];
  zeros?: number;
}) => void {
  let calls = 0;
  return (options) => {
    calls++;
    options.callback?.(BigInt(calls), options.zeros ?? 1, HASH);
    on_window(calls);
  };
}

Deno.test("xpow-mine: rollover reinitializes hasher with new block hash and anchor", async () => {
  let clock = 100 * HOUR_MS + 1000;
  const infos = [
    { block_hash: "0x" + "aa".repeat(32), interval: 100n },
    { block_hash: "0x" + "bb".repeat(32), interval: 101n },
  ];
  let fetches = 0;
  const inits: { block_hash: string; interval: bigint }[] = [];
  const anchors = [10n, 20n];
  const ranges: [bigint, bigint][] = [];
  const records: Record<string, unknown>[] = [];
  await mine_loop({
    token: 1n,
    address: 2n,
    pow_level: 1,
    nonce_length: 8,
    json: true,
    max_intervals: 2,
    fetch_block_hash: () => Promise.resolve(infos[fetches++]),
    init_hasher: (opts) => {
      inits.push({ block_hash: opts.block_hash, interval: opts.interval });
      const interval = opts.interval;
      return Promise.resolve((options) => {
        ranges.push(options.range!);
        options.callback?.(BigInt(ranges.length), options.zeros ?? 1, HASH);
        clock = Number((interval + 1n) * BigInt(HOUR_MS) + 1000n);
      });
    },
    now: () => new Date(clock),
    sleep_ms: () => Promise.resolve(),
    random_anchor: () => anchors.shift() ?? 0n,
    emit_record: (record) => records.push(record),
    emit_line: () => {},
  });
  assertEquals(inits.map((init) => init.block_hash), [
    "0x" + "aa".repeat(32),
    "0x" + "bb".repeat(32),
  ]);
  assertEquals(inits.map((init) => init.interval), [100n, 101n]);
  assertEquals(records.map((record) => record.interval), [100, 101]);
  assertEquals(records.map((record) => record.block_hash), [
    "0x" + "aa".repeat(32),
    "0x" + "bb".repeat(32),
  ]);
  assertEquals(fetches, 2);
  assertEquals(ranges.map(([start]) => start), [10n, 20n]);
});

Deno.test("xpow-mine: emits nothing after interval expiry", async () => {
  let clock = 100 * HOUR_MS + 1000;
  const records: Record<string, unknown>[] = [];
  const lines: string[] = [];
  await mine_loop({
    token: 1n,
    address: 2n,
    pow_level: 1,
    nonce_length: 8,
    json: false,
    max_intervals: 1,
    fetch_block_hash: () =>
      Promise.resolve({
        block_hash: "0x" + "aa".repeat(32),
        interval: 100n,
      }),
    init_hasher: () =>
      Promise.resolve((options) => {
        clock = 101 * HOUR_MS + 1000;
        options.callback?.(1n, 1, HASH);
      }),
    now: () => new Date(clock),
    sleep_ms: () => Promise.resolve(),
    random_anchor: () => 1n,
    emit_record: (record) => records.push(record),
    emit_line: (line) => lines.push(line),
  });
  assertEquals(records, []);
  assertEquals(lines, []);
});

Deno.test("xpow-mine: expired callback does not emit even before window end", async () => {
  let clock = 100 * HOUR_MS + 1000;
  const records: Record<string, unknown>[] = [];
  await mine_loop({
    token: 1n,
    address: 2n,
    pow_level: 1,
    nonce_length: 8,
    json: true,
    max_intervals: 1,
    fetch_block_hash: () =>
      Promise.resolve({
        block_hash: "0x" + "aa".repeat(32),
        interval: 100n,
      }),
    init_hasher: () =>
      Promise.resolve((options) => {
        clock = 101 * HOUR_MS + 1000;
        options.callback?.(1n, 1, HASH);
      }),
    now: () => new Date(clock),
    sleep_ms: () => Promise.resolve(),
    random_anchor: () => 1n,
    emit_record: (record) => records.push(record),
    emit_line: () => {},
  });
  assertEquals(records, []);
});

Deno.test("xpow-mine: transient block hash failures retry with backoff", async () => {
  let clock = 100 * HOUR_MS + 1000;
  let fetches = 0;
  const waits: number[] = [];
  const errors: unknown[] = [];
  const records: Record<string, unknown>[] = [];
  await mine_loop({
    token: 1n,
    address: 2n,
    pow_level: 1,
    nonce_length: 8,
    json: true,
    max_intervals: 1,
    fetch_block_hash: () => {
      fetches++;
      if (fetches === 1) return Promise.reject(new Error("rpc down"));
      return Promise.resolve({
        block_hash: "0x" + "aa".repeat(32),
        interval: 100n,
      });
    },
    init_hasher: () =>
      Promise.resolve(
        fake_hasher(() => {
          clock = 101 * HOUR_MS + 1000;
        }),
      ),
    now: () => new Date(clock),
    sleep_ms: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    random_anchor: () => 1n,
    emit_record: (record) => records.push(record),
    emit_line: () => {},
    on_error: (e) => errors.push(e),
  });
  assertEquals(fetches, 2);
  assertEquals(waits, [1000]);
  assertEquals(errors.length, 1);
  assertEquals(records.map((record) => record.interval), [100]);
});

Deno.test("xpow-mine: blockHashOf retries transient RPC errors", async () => {
  let calls = 0;
  const waits: number[] = [];
  const errors: unknown[] = [];
  const xpow = {
    currentInterval: () => {
      calls++;
      if (calls === 1) return Promise.reject(new Error("rpc down"));
      return Promise.resolve(100n);
    },
    blockHashOf: () => Promise.resolve("0x" + "aa".repeat(32)),
  };
  const result = await blockHashOf(xpow as never, 3, 50, {
    now: () => new Date(100 * HOUR_MS + 1000),
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    on_error: (e) => errors.push(e),
  });
  assertEquals(result, {
    block_hash: "0x" + "aa".repeat(32),
    interval: 100n,
  });
  assertEquals(waits, [0, 50]);
  assertEquals(errors.length, 1);
  assertEquals(Miner.interval(new Date(100 * HOUR_MS + 1000)), 100n);
});
