import { assertEquals, assertRejects } from "@std/assert";
import { AbiCoder, id } from "ethers";
import { call_exception } from "../../test/call-exception.ts";
import { pow_send, pow_send_calldata } from "./pow-tx.ts";
import { CommandFailure } from "../types.ts";

/**
 * @group pow_send: calldata encoding
 */
Deno.test("pow_send: encodes selector + params correctly", async () => {
  let captured: { data: string; to: string } | undefined;
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: (tx: { data: string; to: string }) => {
      captured = tx;
      return Promise.resolve({ wait: () => Promise.resolve() });
    },
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  const token = "0x0000000000000000000000000000000000000003";
  const value = 100n;
  const result = await pow_send({
    pool: pool as never,
    signer: signer as never,
    selector: "supply(address,uint256)",
    token,
    value,
    difficulty: 0n, // zero difficulty = no PoW needed
    timeout: 1000,
    gas: {},
  });
  assertEquals(result, null);
  assertEquals(captured !== undefined, true);
  // verify selector prefix
  const sig = id("supply(address,uint256)").slice(0, 10);
  assertEquals(captured!.data.startsWith(sig), true);
  // verify destination
  assertEquals(captured!.to, pool.target);
  // verify params are encoded after selector
  const params = AbiCoder.defaultAbiCoder().encode(
    ["address", "uint256", "uint256"],
    [token, value, 0n],
  );
  assertEquals(captured!.data, sig + params.slice(2));
});
Deno.test("pow_send: waits for receipt with timeout", async () => {
  const waited: [number | undefined, number | undefined][] = [];
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () =>
      Promise.resolve({
        wait: (confirmations?: number, timeout?: number) => {
          waited.push([confirmations, timeout]);
          return Promise.resolve({ status: 1 });
        },
      }),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  const result = await pow_send({
    pool: pool as never,
    signer: signer as never,
    selector: "supply(address,uint256)",
    token: "0x0000000000000000000000000000000000000003",
    value: 1n,
    difficulty: 0n,
    timeout: 4321,
    gas: {},
  });
  assertEquals(result, null);
  assertEquals(waited, [[1, 4321]]);
});
/**
 * @group pow_send: call-exception
 */
Deno.test("pow_send: CALL_EXCEPTION returns reason", async () => {
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () => Promise.reject(call_exception("pool paused")),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  const result = await pow_send({
    pool: pool as never,
    signer: signer as never,
    selector: "supply(address,uint256)",
    token: "0x0000000000000000000000000000000000000003",
    value: 1n,
    difficulty: 0n,
    timeout: 1000,
    gas: {},
  });
  assertEquals(result instanceof CommandFailure, true);
  assertEquals((result as CommandFailure).reason, "pool paused");
});
Deno.test("pow_send: receipt wait CALL_EXCEPTION returns reason", async () => {
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () =>
      Promise.resolve({
        wait: () => Promise.reject(call_exception("receipt reverted")),
      }),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  const result = await pow_send({
    pool: pool as never,
    signer: signer as never,
    selector: "supply(address,uint256)",
    token: "0x0000000000000000000000000000000000000003",
    value: 1n,
    difficulty: 0n,
    timeout: 1000,
    gas: {},
  });
  assertEquals(result instanceof CommandFailure, true);
  assertEquals((result as CommandFailure).reason, "receipt reverted");
});
/**
 * @group pow_send: non-call-exception
 */
Deno.test("pow_send: non-CALL_EXCEPTION rethrows", async () => {
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () => Promise.reject(new Error("timeout")),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  await assertRejects(
    () =>
      pow_send({
        pool: pool as never,
        signer: signer as never,
        selector: "supply(address,uint256)",
        token: "0x0000000000000000000000000000000000000003",
        value: 1n,
        difficulty: 0n,
        timeout: 1000,
        gas: {},
      }),
    Error,
    "timeout",
  );
});
Deno.test("pow_send: receipt wait timeout rethrows", async () => {
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () =>
      Promise.resolve({
        wait: () => Promise.reject(new Error("receipt timeout")),
      }),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  await assertRejects(
    () =>
      pow_send({
        pool: pool as never,
        signer: signer as never,
        selector: "supply(address,uint256)",
        token: "0x0000000000000000000000000000000000000003",
        value: 1n,
        difficulty: 0n,
        timeout: 1000,
        gas: {},
      }),
    Error,
    "receipt timeout",
  );
});
/**
 * @group pow_send: gas forwarding
 */
Deno.test("pow_send: forwards gas options to transaction", async () => {
  let captured: Record<string, unknown> | undefined;
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: (tx: Record<string, unknown>) => {
      captured = tx;
      return Promise.resolve({ wait: () => Promise.resolve() });
    },
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  await pow_send({
    pool: pool as never,
    signer: signer as never,
    selector: "borrow(address,uint256)",
    token: "0x0000000000000000000000000000000000000003",
    value: 50n,
    difficulty: 0n,
    timeout: 1000,
    gas: { gasLimit: 300000 },
  });
  assertEquals(captured!.gasLimit, 300000);
});

/**
 * @group pow_send_calldata: calldata encoding + send path
 */
Deno.test("pow_send_calldata: sends exactly the supplied calldata at difficulty 0", async () => {
  let captured: { data: string; to: string } | undefined;
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: (tx: { data: string; to: string }) => {
      captured = tx;
      return Promise.resolve({ wait: () => Promise.resolve() });
    },
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  const user = "0x0000000000000000000000000000000000000003";
  const calldata = id("liquidate(address,uint8)").slice(0, 10) +
    AbiCoder.defaultAbiCoder().encode(
      ["address", "uint8", "uint256"],
      [user, 2, 0n],
    ).slice(2);
  const result = await pow_send_calldata({
    pool: pool as never,
    signer: signer as never,
    calldata,
    difficulty: 0n,
    timeout: 1000,
    gas: {},
  });
  assertEquals(result, null);
  assertEquals(captured!.data, calldata);
  assertEquals(captured!.to, pool.target);
});

Deno.test("pow_send_calldata: waits for receipt with timeout", async () => {
  const waited: [number | undefined, number | undefined][] = [];
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () =>
      Promise.resolve({
        wait: (confirmations?: number, timeout?: number) => {
          waited.push([confirmations, timeout]);
          return Promise.resolve({ status: 1 });
        },
      }),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  const result = await pow_send_calldata({
    pool: pool as never,
    signer: signer as never,
    calldata: "0x1234",
    difficulty: 0n,
    timeout: 4321,
    gas: {},
  });
  assertEquals(result, null);
  assertEquals(waited, [[1, 4321]]);
});

Deno.test("pow_send_calldata: CALL_EXCEPTION returns reason", async () => {
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () => Promise.reject(call_exception("pool paused")),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  const result = await pow_send_calldata({
    pool: pool as never,
    signer: signer as never,
    calldata: "0x1234",
    difficulty: 0n,
    timeout: 1000,
    gas: {},
  });
  assertEquals(result instanceof CommandFailure, true);
  assertEquals((result as CommandFailure).reason, "pool paused");
});

Deno.test("pow_send_calldata: receipt wait CALL_EXCEPTION returns reason", async () => {
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () =>
      Promise.resolve({
        wait: () => Promise.reject(call_exception("receipt reverted")),
      }),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  const result = await pow_send_calldata({
    pool: pool as never,
    signer: signer as never,
    calldata: "0x1234",
    difficulty: 0n,
    timeout: 1000,
    gas: {},
  });
  assertEquals(result instanceof CommandFailure, true);
  assertEquals((result as CommandFailure).reason, "receipt reverted");
});

Deno.test("pow_send_calldata: receipt wait timeout rethrows", async () => {
  const signer = {
    getAddress: () =>
      Promise.resolve(
        "0x0000000000000000000000000000000000000001",
      ),
    sendTransaction: () =>
      Promise.resolve({
        wait: () => Promise.reject(new Error("receipt timeout")),
      }),
  };
  const pool = {
    target: "0x0000000000000000000000000000000000000002",
    blockHash: () =>
      Promise.resolve(
        "0x" + "00".repeat(32),
      ),
  };
  await assertRejects(
    () =>
      pow_send_calldata({
        pool: pool as never,
        signer: signer as never,
        calldata: "0x1234",
        difficulty: 0n,
        timeout: 1000,
        gas: {},
      }),
    Error,
    "receipt timeout",
  );
});
