import { assertEquals, assertRejects } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { cli_next } from "../banq-cli/cli-router.ts";

const OPTS = {
  permissions: { env: true },
};
/**
 * @group positive tests
 */
Deno.test("banq -p P000 [borrow, 1.0, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["borrow", 1.0, "APOW"] };
  const call = ["borrow", [1.0, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [borrow, 1.0, XPOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["borrow", 1.0, "XPOW"] } as unknown;
  const call = ["borrow", [1.0, "XPOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
/**
 * @group boundary value tests
 */
Deno.test("banq -p P000 [borrow, 0.0, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["borrow", 0.0, "APOW"] };
  const call = ["borrow", [0.0, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [borrow, 0.0000000001, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["borrow", 0.0000000001, "APOW"] };
  const call = ["borrow", [0.0000000001, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [borrow, 1e18, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["borrow", 1e18, "APOW"] };
  const call = ["borrow", [1e18, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test(
  "banq -p P000 [borrow, 1.123456789012345678, APOW]",
  OPTS,
  async () => {
    const args = {
      pool: "P000",
      rest: ["borrow", 1.123456789012345678, "APOW"],
    };
    const call = ["borrow", [1.123456789012345678, "APOW"], [false]];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
/**
 * @group negative tests
 */
Deno.test("banq -p P000 [borrow]", OPTS, () => {
  const args = { pool: "P000", rest: ["borrow"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -p P000 [borrow, -1.0]", OPTS, () => {
  const args = { pool: "P000", rest: ["borrow", -1.0] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid amount: -1",
  );
});
Deno.test("banq -p P000 [borrow, 1.0]", OPTS, () => {
  const args = { pool: "P000", rest: ["borrow", 1.0] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -p P000 [borrow, 1.0, XYZT]", OPTS, async () => {
  const args = { pool: "P000", rest: ["borrow", 1.0, "XYZT"] };
  const call = ["borrow", [1.0, "XYZT"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P999 [borrow, 1.0, APOW]", OPTS, () => {
  const args = { pool: "P999", rest: ["borrow", 1.0, "APOW"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid pool: P999",
  );
});

Deno.test(
  "banq -p P000 [borrow, exact decimal string, APOW]",
  OPTS,
  async () => {
    const amount = "9007199254740993.123456789012345678";
    const args = { pool: "P000", rest: ["borrow", amount, "APOW"] };
    const call = ["borrow", [amount, "APOW"], [false]];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
