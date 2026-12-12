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
Deno.test("banq -oT000 [refresh, XPOW, APOW]", OPTS, async () => {
  const args = { oracle: "T000", rest: ["refresh", "XPOW", "APOW"] };
  const call = ["refresh", ["XPOW", "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
/**
 * @group negative tests
 */
Deno.test("banq -oT000 [refresh]", OPTS, () => {
  const args = { oracle: "T000", rest: ["refresh"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -oT000 [refresh, XYZT]", OPTS, () => {
  const args = { oracle: "T000", rest: ["refresh", "XYZT"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -oT000 [refresh, XPOW]", OPTS, () => {
  const args = { oracle: "T000", rest: ["refresh", "XPOW"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -oT000 [refresh, XPOW, XYZT]", OPTS, async () => {
  const args = { oracle: "T000", rest: ["refresh", "XPOW", "XYZT"] };
  const call = ["refresh", ["XPOW", "XYZT"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
