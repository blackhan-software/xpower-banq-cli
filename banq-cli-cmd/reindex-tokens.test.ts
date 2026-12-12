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
Deno.test("banq -p P000 -M supply [reindex, APOW]", OPTS, async () => {
  const args = {
    pool: "P000",
    mode: "supply",
    rest: ["reindex", "APOW"],
  };
  const call = ["reindex", ["sAPOW", false], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P000 -M supply [reindex, XPOW]", OPTS, async () => {
  const args = {
    pool: "P000",
    mode: "supply",
    rest: ["reindex", "XPOW"],
  };
  const call = ["reindex", ["sXPOW", false], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test(
  "banq -p P000 -M supply -w 100@all [reindex, APOW]",
  OPTS,
  async () => {
    const args = {
      pool: "P000",
      mode: "supply",
      watch: "100@all",
      rest: ["reindex", "APOW"],
    };
    const call = ["reindex", ["sAPOW", JSON.stringify([100, Infinity])], [
      false,
    ]];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
/**
 * @group negative tests
 */
Deno.test("banq -p P000 -M supply [reindex]", OPTS, () => {
  const args = {
    pool: "P000",
    mode: "supply",
    rest: ["reindex"],
  };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -p P000 -M borrow [reindex, XYZT]", OPTS, async () => {
  const args = {
    pool: "P000",
    mode: "borrow",
    rest: ["reindex", "XYZT"],
  };
  const call = ["reindex", ["bXYZT", false], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq -p P999 -M supply [reindex, APOW]", OPTS, () => {
  const args = {
    pool: "P999",
    mode: "supply",
    rest: ["reindex", "APOW"],
  };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid pool: P999",
  );
});
Deno.test("banq -p P000 [reindex, AVAX]", OPTS, () => {
  const args = {
    pool: "P000",
    rest: ["reindex", "AVAX"],
  };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid mode: undefined",
  );
});
