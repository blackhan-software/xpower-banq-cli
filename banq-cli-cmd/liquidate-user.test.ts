import { assertEquals, assertRejects } from "@std/assert";
import { AbiCoder, id } from "ethers";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { cli_next } from "../banq-cli/cli-router.ts";
import { liquidate_calldata } from "./liquidate-user.ts";

const OPTS = {
  permissions: { env: true },
};
/**
 * @group positive tests
 */
Deno.test("banq -p P000 [liquidate, 0x1n]", OPTS, async () => {
  const args = { pool: "P000", rest: ["liquidate", 0x1n] };
  const call = [
    "liquidate",
    ["0x0000000000000000000000000000000000000001", 0],
    [false],
  ];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
/**
 * @group negative tests
 */
Deno.test("banq -p P000 [liquidate]", OPTS, () => {
  const args = { pool: "P000", rest: ["liquidate"] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "insufficient arguments",
  );
});
Deno.test("banq -p P000 [liquidate, -0x1n]", OPTS, () => {
  const args = { pool: "P000", rest: ["liquidate", -0x1n] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid address: -1",
  );
});
Deno.test("banq -p P999 [liquidate, 0x1n]", OPTS, () => {
  const args = { pool: "P999", rest: ["liquidate", 0x1n] };
  assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "invalid pool: P999",
  );
});

/**
 * @group pow calldata layout
 */
Deno.test("liquidate: calldata includes trailing uint256 nonce slot", () => {
  const user = "0x0000000000000000000000000000000000000001";
  const partial_exp = 3;
  const expected = id("liquidate(address,uint8)").slice(0, 10) +
    AbiCoder.defaultAbiCoder().encode(
      ["address", "uint8", "uint256"],
      [user, partial_exp, 0n],
    ).slice(2);
  assertEquals(liquidate_calldata(user, partial_exp), expected);
});
