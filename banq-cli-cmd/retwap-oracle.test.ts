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
Deno.test("banq -oT000 [retwap, XPOW, APOW]", OPTS, async () => {
  const args = { oracle: "T000", rest: ["retwap", "XPOW", "APOW"] };
  const call = ["retwap", ["XPOW", "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test(
  "banq -oT000 -w 100@all [retwap, XPOW, APOW]",
  OPTS,
  async () => {
    const args = {
      oracle: "T000",
      watch: "100@all",
      rest: ["retwap", "XPOW", "APOW"],
    };
    const call = [
      "retwap",
      ["XPOW", "APOW", JSON.stringify([100, Infinity])],
      [false],
    ];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);
/**
 * @group negative tests
 */
Deno.test("banq -oT000 [retwap]", OPTS, () => {
  const args = { oracle: "T000", rest: ["retwap"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -oT000 [retwap, XYZT]", OPTS, () => {
  const args = { oracle: "T000", rest: ["retwap", "XYZT"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -oT000 [retwap, XPOW]", OPTS, () => {
  const args = { oracle: "T000", rest: ["retwap", "XPOW"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -oT000 [retwap, XPOW, XYZT]", OPTS, async () => {
  const args = { oracle: "T000", rest: ["retwap", "XPOW", "XYZT"] };
  const call = ["retwap", ["XPOW", "XYZT"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
