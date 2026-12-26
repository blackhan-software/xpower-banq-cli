import { assertEquals } from "@std/assert";
import { AbiCoder, ethers, id } from "ethers";
import { MAX_UINT40 } from "../../constant/index.ts";
import { supplyData } from "./supply-data.ts";

/**
 * @group supplyData: encoding
 */
Deno.test("supplyData: v11b encoding matches legacy AbiCoder", () => {
  const account = "0x0000000000000000000000000000000000000001";
  const token = "0x0000000000000000000000000000000000000002";
  const amount = 2000000000000000000n;

  const result = supplyData("v11b", account, token, amount);

  const selector = id("supply(address,address,uint256,uint256)").slice(0, 10);
  const args = AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "uint256", "uint256", "uint256"],
    [account, token, amount, ethers.MaxUint256, 0n],
  );
  assertEquals(selector, "0xf62256c7");
  assertEquals(result, selector + args.slice(2));
});

Deno.test("supplyData: v11c and v12a use uint40 preimage", () => {
  const account = "0x0000000000000000000000000000000000000001";
  const token = "0x0000000000000000000000000000000000000002";
  const amount = 2000000000000000000n;

  const selector = id("supply(address,address,uint256,uint40)").slice(0, 10);
  const args = AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "uint256", "uint40", "uint256"],
    [account, token, amount, (1n << 40n) - 1n, 0n],
  );
  const expected = selector + args.slice(2);

  assertEquals(selector, "0x635109cb");
  assertEquals(MAX_UINT40, (1n << 40n) - 1n);
  assertEquals(supplyData("v11c", account, token, amount), expected);
  assertEquals(supplyData("v12a", account, token, amount), expected);
});

/**
 * @group supplyData: different inputs
 */
Deno.test("supplyData: different accounts produce different encoding", () => {
  const token = "0x0000000000000000000000000000000000000002";
  const amount = 1000000000000000000n;

  const a = supplyData(
    "v12a",
    "0x0000000000000000000000000000000000000001",
    token,
    amount,
  );
  const b = supplyData(
    "v12a",
    "0x0000000000000000000000000000000000000003",
    token,
    amount,
  );

  assertEquals(a !== b, true);
});

Deno.test("supplyData: zero amount produces valid hex", () => {
  const result = supplyData(
    "v12a",
    "0x0000000000000000000000000000000000000001",
    "0x0000000000000000000000000000000000000002",
    0n,
  );
  assertEquals(typeof result, "string");
  assertEquals(result.length > 10, true);
});
