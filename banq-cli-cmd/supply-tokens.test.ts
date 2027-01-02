import { assertEquals, assertRejects } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { cli_next } from "../banq-cli/cli-router.ts";
import { parse } from "../banq-cli/cli-args.ts";

const OPTS = {
  permissions: { env: true },
};
/**
 * @group positive tests
 */
Deno.test("banq -p P000 [supply, 1.0, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["supply", 1.0, "APOW"] };
  const call = ["supply", [1.0, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [supply, 1.0, XPOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["supply", 1.0, "XPOW"] } as unknown;
  const call = ["supply", [1.0, "XPOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
/**
 * @group boundary value tests
 */
Deno.test("banq -p P000 [supply, 0.0, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["supply", 0.0, "APOW"] };
  const call = ["supply", [0.0, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [supply, 0.0000000001, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["supply", 0.0000000001, "APOW"] };
  const call = ["supply", [0.0000000001, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 [supply, 1e18, APOW]", OPTS, async () => {
  const args = { pool: "P000", rest: ["supply", 1e18, "APOW"] };
  const call = ["supply", [1e18, "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test(
  "banq -p P000 [supply, 1.123456789012345678, APOW]",
  OPTS,
  async () => {
    const args = {
      pool: "P000",
      rest: ["supply", 1.123456789012345678, "APOW"],
    };
    const call = ["supply", [1.123456789012345678, "APOW"], [false]];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
/**
 * @group negative tests
 */
Deno.test("banq -p P000 [supply]", OPTS, () => {
  const args = { pool: "P000", rest: ["supply"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -p P000 [supply, -1.0]", OPTS, () => {
  const args = { pool: "P000", rest: ["supply", -1.0] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid amount: -1",
  );
});
Deno.test("banq -p P000 [supply, 1.0]", OPTS, () => {
  const args = { pool: "P000", rest: ["supply", 1.0] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -p P000 [supply, 1.0, XYZT]", OPTS, async () => {
  const args = { pool: "P000", rest: ["supply", 1.0, "XYZT"] };
  const call = ["supply", [1.0, "XYZT"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P999 [supply, 1.0, APOW]", OPTS, () => {
  const args = { pool: "P999", rest: ["supply", 1.0, "APOW"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid pool: P999",
  );
});

Deno.test(
  "banq -p P000 [supply, exact decimal string, APOW]",
  OPTS,
  async () => {
    const amount = "9007199254740993.123456789012345678";
    const args = { pool: "P000", rest: ["supply", amount, "APOW"] };
    const call = ["supply", [amount, "APOW"], [false]];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);

Deno.test(
  "banq parsed [supply, exact decimal, APOW] dry-run",
  OPTS,
  async () => {
    const amount = "9007199254740993.123456789012345678";
    const args = parse(["-p", "P000", "supply", amount, "APOW"]);
    const next = await cli_next(args);
    assertEquals(next.value, ["supply", [amount, "APOW"], [false]]);
  },
);
