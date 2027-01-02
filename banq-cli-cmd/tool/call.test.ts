import { assertEquals, assertRejects } from "@std/assert";
import { makeError } from "ethers";
import { call_exception } from "../../test/call-exception.ts";
import { call } from "./call.ts";
import { BROADCAST, CommandFailure } from "../types.ts";

/**
 * @group call: success
 */
Deno.test("call: success returns [args, [BROADCAST]]", async () => {
  const result = await call(
    () => Promise.resolve(),
    [1.0, "APOW"],
  );
  assertEquals(result, [[1.0, "APOW"], [BROADCAST]]);
});
Deno.test("call: transaction response waits for receipt with timeout", async () => {
  const waited: [number | undefined, number | undefined][] = [];
  const result = await call(
    () =>
      Promise.resolve({
        wait: (confirmations?: number, timeout?: number) => {
          waited.push([confirmations, timeout]);
          return Promise.resolve({ status: 1 });
        },
      }),
    [1.0, "APOW"],
    1234,
  );
  assertEquals(result, [[1.0, "APOW"], [BROADCAST]]);
  assertEquals(waited, [[1, 1234]]);
});
/**
 * @group call: call-exception
 */
Deno.test("call: CALL_EXCEPTION returns [args, [reason]]", async () => {
  const result = await call(
    () => Promise.reject(call_exception("insufficient balance")),
    [1.0, "APOW"],
  );
  const [args, results] = result;
  assertEquals(args, [1.0, "APOW"]);
  assertEquals(results.length, 1);
  assertEquals(results[0] instanceof CommandFailure, true);
  assertEquals((results[0] as CommandFailure).reason, "insufficient balance");
});
Deno.test("call: receipt wait CALL_EXCEPTION returns [args, [reason]]", async () => {
  const result = await call(
    () =>
      Promise.resolve({
        wait: () => Promise.reject(call_exception("receipt reverted")),
      }),
    [1.0, "APOW"],
    1234,
  );
  const [args, results] = result;
  assertEquals(args, [1.0, "APOW"]);
  assertEquals(results.length, 1);
  assertEquals(results[0] instanceof CommandFailure, true);
  assertEquals((results[0] as CommandFailure).reason, "receipt reverted");
});
Deno.test("call: CALL_EXCEPTION with null reason", async () => {
  const err = makeError("revert", "CALL_EXCEPTION", {
    action: "call",
    data: "0x",
    reason: null,
    transaction: {
      to: "0x0000000000000000000000000000000000000000",
      data: "0x",
    },
    invocation: null,
    revert: null,
  });
  const result = await call(
    () => Promise.reject(err),
    ["XPOW"],
  );
  const [args, results] = result;
  assertEquals(args, ["XPOW"]);
  assertEquals(results[0] instanceof CommandFailure, true);
  assertEquals((results[0] as CommandFailure).reason, "transaction failed");
});
/**
 * @group call: non-call-exception
 */
Deno.test("call: non-CALL_EXCEPTION rethrows", async () => {
  await assertRejects(
    () => call(() => Promise.reject(new Error("network")), ["APOW"]),
    Error,
    "network",
  );
});
Deno.test("call: receipt wait timeout rethrows", async () => {
  await assertRejects(
    () =>
      call(
        () =>
          Promise.resolve({
            wait: () => Promise.reject(new Error("timeout")),
          }),
        ["APOW"],
        1234,
      ),
    Error,
    "timeout",
  );
});
