import { assertEquals, assertRejects } from "@std/assert";
import { ethers } from "ethers";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { parse } from "../banq-cli/cli-args.ts";
import { cli_next } from "../banq-cli/cli-router.ts";
import { oracle_abi } from "../contract/abi/abis.ts";
import { refresh_key, REFRESH_SELECTOR } from "../contract/read/oracle.ts";
import { call_exception } from "../test/call-exception.ts";
import {
  DELAY_SAFETY_MARGIN_S,
  execute_refresh,
  refresh_calldata,
} from "./refresh-oracle.ts";
import { CommandFailure } from "./types.ts";

const OPTS = {
  permissions: { env: true },
};
const SOURCE = "0x0000000000000000000000000000000000000001";
const TARGET = "0x0000000000000000000000000000000000000002";
const ORACLE = "0x0000000000000000000000000000000000000003";
const IFACE = new ethers.Interface(oracle_abi("v12a"));

function receipt_for(
  event: "Pending" | "Refresh",
  args: unknown[],
): ethers.TransactionReceipt {
  const encoded = IFACE.encodeEventLog(IFACE.getEvent(event)!, args);
  return {
    logs: [{
      address: ORACLE,
      topics: encoded.topics,
      data: encoded.data,
      blockNumber: 1,
      blockHash: "0x" + "00".repeat(32),
      transactionHash: "0x" + "11".repeat(32),
      transactionIndex: 0,
      logIndex: 0,
      removed: false,
      index: 0,
    }],
  } as unknown as ethers.TransactionReceipt;
}

function refresh_receipt(): ethers.TransactionReceipt {
  return receipt_for("Refresh", [
    SOURCE,
    TARGET,
    [1n, 2n, 3n, 18],
  ]);
}

function pending_receipt(): ethers.TransactionReceipt {
  return receipt_for("Pending", [refresh_key(SOURCE, TARGET), 123n]);
}

function oracle_mock(opts: {
  delayed: Array<[bigint, boolean]>;
  difficulty: bigint | bigint[];
}) {
  const delayed = [...opts.delayed];
  const difficulties = Array.isArray(opts.difficulty)
    ? [...opts.difficulty]
    : [opts.difficulty];
  const delayed_keys: string[] = [];
  return {
    contract: {
      target: ORACLE,
      interface: IFACE,
      delayedOf: (key: string) => {
        delayed_keys.push(key);
        const next = delayed.shift() ?? delayed.at(-1) ?? [0n, false];
        return Promise.resolve(next);
      },
      refreshDifficulty: () =>
        Promise.resolve(
          difficulties.length > 1 ? difficulties.shift()! : difficulties[0],
        ),
    } as unknown as ethers.Contract,
    delayed_keys,
  };
}

function signer_mock(reason?: string) {
  return {
    getAddress: () => Promise.resolve(SOURCE),
    sendTransaction: () => {
      if (reason !== undefined) return Promise.reject(call_exception(reason));
      return Promise.resolve({
        wait: () => Promise.resolve(refresh_receipt()),
      });
    },
  } as unknown as ethers.Signer;
}

/**
 * @group positive tests
 */
Deno.test("banq -oT000 [refresh, XPOW, APOW]", OPTS, async () => {
  const args = { oracle: "T000", rest: ["refresh", "XPOW", "APOW"] };
  const call = ["refresh", ["XPOW", "APOW"], [false]];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});
Deno.test("banq --wait [refresh, XPOW, APOW]", OPTS, async () => {
  const args = parse(["--wait", "refresh", "XPOW", "APOW"]);
  assertEquals(args.wait, true);
  const next = await cli_next(args);
  assertEquals(next.value, ["refresh", ["XPOW", "APOW"], [false]]);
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

/**
 * @group refresh flow
 */
Deno.test("refresh: calldata has selector + source/target/nonce slot", () => {
  const expected = ethers.id("refresh(address,address)").slice(0, 10) +
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "address", "uint256"],
      [SOURCE, TARGET, 0n],
    ).slice(2);
  assertEquals(REFRESH_SELECTOR, expected.slice(0, 10));
  assertEquals(refresh_calldata(SOURCE, TARGET), expected);
});

Deno.test("refresh: delayed key matches Solidity packed encoding", () => {
  const expected = ethers.solidityPackedKeccak256(
    ["bytes4", "address", "address"],
    [REFRESH_SELECTOR, SOURCE, TARGET],
  );
  assertEquals(refresh_key(SOURCE, TARGET), expected);
});

Deno.test("refresh: difficulty = 0 sends raw calldata with receipt", async () => {
  const { contract } = oracle_mock({
    delayed: [[0n, false]],
    difficulty: 0n,
  });
  const sent: unknown[] = [];
  const reason = await execute_refresh({
    oracle: contract,
    signer: signer_mock(),
    source: SOURCE,
    target: TARGET,
    wait: false,
    timeout: 1000,
    gas: {},
    send_tx: (opts) => {
      sent.push(opts);
      return Promise.resolve(refresh_receipt());
    },
    pow_send: () => {
      throw new Error("unexpected pow path");
    },
  });
  assertEquals(reason, null);
  assertEquals(sent.length, 1);
  assertEquals(
    (sent[0] as { data: string }).data,
    refresh_calldata(SOURCE, TARGET),
  );
});

Deno.test("refresh: difficulty > 0 uses pow path with raw calldata", async () => {
  const { contract } = oracle_mock({
    delayed: [[0n, false]],
    difficulty: 12n,
  });
  const sent: unknown[] = [];
  const reason = await execute_refresh({
    oracle: contract,
    signer: signer_mock(),
    source: SOURCE,
    target: TARGET,
    wait: false,
    timeout: 1000,
    gas: {},
    send_tx: () => {
      throw new Error("unexpected raw send path");
    },
    pow_send: (opts) => {
      sent.push(opts);
      return Promise.resolve(refresh_receipt());
    },
  });
  assertEquals(reason, null);
  assertEquals(sent.length, 1);
  assertEquals(
    (sent[0] as { calldata: string; difficulty: bigint }).calldata,
    refresh_calldata(SOURCE, TARGET),
  );
  assertEquals((sent[0] as { difficulty: bigint }).difficulty, 12n);
});

Deno.test("refresh: pending without --wait returns failure without sending", async () => {
  const { contract } = oracle_mock({
    delayed: [[3600n, true]],
    difficulty: 0n,
  });
  let sent = 0;
  const reason = await execute_refresh({
    oracle: contract,
    signer: signer_mock(),
    source: SOURCE,
    target: TARGET,
    wait: false,
    timeout: 1000,
    gas: {},
    send_tx: () => {
      sent++;
      return Promise.resolve(refresh_receipt());
    },
  });
  assertEquals(reason instanceof CommandFailure, true);
  assertEquals((reason as CommandFailure).reason.includes("pending"), true);
  assertEquals(sent, 0);
});

Deno.test("refresh: pending with --wait waits delta + margin then sends", async () => {
  const { contract } = oracle_mock({
    delayed: [[3600n, true], [0n, false]],
    difficulty: 0n,
  });
  const sleeps: number[] = [];
  let sent = 0;
  const reason = await execute_refresh({
    oracle: contract,
    signer: signer_mock(),
    source: SOURCE,
    target: TARGET,
    wait: true,
    timeout: 1000,
    gas: {},
    sleep_ms: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    send_tx: () => {
      sent++;
      return Promise.resolve(refresh_receipt());
    },
  });
  assertEquals(reason, null);
  assertEquals(sleeps, [(3600 + DELAY_SAFETY_MARGIN_S) * 1000]);
  assertEquals(sent, 1);
});

Deno.test("refresh: Pending receipt without --wait reports armed, not success", async () => {
  const { contract } = oracle_mock({
    delayed: [[0n, false]],
    difficulty: 0n,
  });
  let sent = 0;
  const reason = await execute_refresh({
    oracle: contract,
    signer: signer_mock(),
    source: SOURCE,
    target: TARGET,
    wait: false,
    timeout: 1000,
    gas: {},
    send_tx: () => {
      sent++;
      return Promise.resolve(pending_receipt());
    },
  });
  assertEquals(reason instanceof CommandFailure, true);
  assertEquals((reason as CommandFailure).reason.includes("armed"), true);
  assertEquals(sent, 1);
});

Deno.test("refresh: Pending receipt with --wait waits and resends until Refresh", async () => {
  const { contract } = oracle_mock({
    delayed: [[0n, false], [1800n, true], [0n, false]],
    difficulty: 0n,
  });
  const sleeps: number[] = [];
  const receipts = [pending_receipt(), refresh_receipt()];
  let sent = 0;
  const reason = await execute_refresh({
    oracle: contract,
    signer: signer_mock(),
    source: SOURCE,
    target: TARGET,
    wait: true,
    timeout: 1000,
    gas: {},
    sleep_ms: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    send_tx: () => Promise.resolve(receipts[sent++]),
  });
  assertEquals(reason, null);
  assertEquals(sent, 2);
  assertEquals(sleeps, [(1800 + DELAY_SAFETY_MARGIN_S) * 1000]);
});

Deno.test("refresh: Delayed/PowLimited reverts map to failures", async () => {
  for (const text of ["Delayed(key, 3600)", "PowLimited(key, 12)"]) {
    const { contract } = oracle_mock({
      delayed: [[0n, false]],
      difficulty: 0n,
    });
    const reason = await execute_refresh({
      oracle: contract,
      signer: signer_mock(text),
      source: SOURCE,
      target: TARGET,
      wait: false,
      timeout: 1000,
      gas: {},
    });
    assertEquals(reason instanceof CommandFailure, true);
    assertEquals((reason as CommandFailure).reason, text);
  }
});
