import { assertEquals, assertRejects } from "@std/assert";
import { MaxUint256 } from "ethers";
import { call_exception } from "../../test/call-exception.ts";
import { approve } from "./approve.ts";
import { CommandFailure } from "../types.ts";

const SPENDER = "0x0000000000000000000000000000000000000002";
const ACCOUNT = "0x0000000000000000000000000000000000000001";

Deno.test("approve: skips approval when allowance is sufficient", async () => {
  let approved = false;
  const token = {
    allowance: () => Promise.resolve(1000n),
    approve: () => {
      approved = true;
      return Promise.resolve({ wait: () => Promise.resolve() });
    },
  } as never;
  const result = await approve(token, SPENDER, 500n, ACCOUNT, {});
  assertEquals(result, null);
  assertEquals(approved, false);
});

Deno.test("approve: approves max allowance and waits when needed", async () => {
  let spender = "";
  let amount = 0n;
  let waited = 0;
  const token = {
    allowance: () => Promise.resolve(100n),
    approve: (to: string, value: bigint) => {
      spender = to;
      amount = value;
      return Promise.resolve({
        wait: (confirmations: number) => {
          waited = confirmations;
          return Promise.resolve();
        },
      });
    },
  } as never;
  const result = await approve(token, SPENDER, 500n, ACCOUNT, {});
  assertEquals(result, null);
  assertEquals(spender, SPENDER);
  assertEquals(amount, MaxUint256);
  assertEquals(waited, 1);
});

Deno.test("approve: revert becomes CommandFailure", async () => {
  const token = {
    allowance: () => Promise.resolve(0n),
    approve: () =>
      Promise.reject(call_exception("approval reverted", "estimateGas")),
  } as never;
  const result = await approve(token, SPENDER, 500n, ACCOUNT, {});
  assertEquals(result instanceof CommandFailure, true);
  assertEquals((result as CommandFailure).reason, "approval reverted");
});

Deno.test("approve: non-call errors rethrow", async () => {
  const token = {
    allowance: () => Promise.reject(new Error("network down")),
  } as never;
  await assertRejects(
    () => approve(token, SPENDER, 500n, ACCOUNT, {}),
    Error,
    "network down",
  );
});
