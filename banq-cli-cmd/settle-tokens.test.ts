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
Deno.test("banq -p P000 [settle, 1.0, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["settle", 1.0, "APOW"] };
  const call = ["settle", [1.0, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [settle, 1.0, XPOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["settle", 1.0, "XPOW"] } as unknown;
  const call = ["settle", [1.0, "XPOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
/**
 * @group boundary value tests
 */
Deno.test("banq -p P000 [settle, 0.0, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["settle", 0.0, "APOW"] };
  const call = ["settle", [0.0, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [settle, 0.0000000001, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["settle", 0.0000000001, "APOW"] };
  const call = ["settle", [0.0000000001, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [settle, 1e18, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["settle", 1e18, "APOW"] };
  const call = ["settle", [1e18, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test(
  "banq -p P000 [settle, 1.123456789012345678, APOW]",
  OPTS,
  async () => {
    const args = {
      pool: "P000",
      rest: ["settle", 1.123456789012345678, "APOW"],
    };
    const call = ["settle", [1.123456789012345678, "APOW"], [false]];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
/**
 * @group negative tests
 */
Deno.test("banq -p P000 [settle]", OPTS, () => {
  const args = { pool: "P000", rest: ["settle"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -p P000 [settle, -1.0]", OPTS, () => {
  const args = { pool: "P000", rest: ["settle", -1.0] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid amount: -1",
  );
});
Deno.test("banq -p P000 [settle, 1.0]", OPTS, () => {
  const args = { pool: "P000", rest: ["settle", 1.0] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -p P000 [settle, 1.0, XYZT]", OPTS, async () => {
  const args = { pool: "P000", rest: ["settle", 1.0, "XYZT"] };
  const call = ["settle", [1.0, "XYZT"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P999 [settle, 1.0, APOW]", OPTS, () => {
  const args = { pool: "P999", rest: ["settle", 1.0, "APOW"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid pool: P999",
  );
});

Deno.test(
  "banq -p P000 [settle, exact decimal string, APOW]",
  OPTS,
  async () => {
    const amount = "9007199254740993.123456789012345678";
    const args = { pool: "P000", rest: ["settle", amount, "APOW"] };
    const call = ["settle", [amount, "APOW"], [false]];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
