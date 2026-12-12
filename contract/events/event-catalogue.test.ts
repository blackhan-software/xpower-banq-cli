import { assertEquals, assertNotEquals } from "@std/assert";
import { ethers } from "ethers";

import type { RunVersion } from "../../arg/types.ts";
import { pool_abi, position_abi, vault_abi } from "../abi/abis.ts";
import {
  decode_event_log,
  event_definition,
  EVENT_DEFINITIONS,
  type EventDefinition,
  topics_for,
} from "./event-catalogue.ts";

const WRAPPER_ABI = [
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
];

const ADDRESS = ethers.getAddress("0x1000000000000000000000000000000000000002");
const ACTOR = ethers.getAddress("0x10000000000000000000000000000000000000e0");

function iface_for(
  definition: EventDefinition,
  run: RunVersion,
): { interface: ethers.Interface; name: string } {
  if (definition.family === "wrapper") {
    const name = typeof definition.solidity === "string"
      ? definition.solidity
      : definition.solidity[run]!;
    return { interface: new ethers.Interface(WRAPPER_ABI), name };
  }
  const abi = definition.family === "pool"
    ? pool_abi(run)
    : definition.family === "position"
    ? position_abi(run)
    : vault_abi(run);
  const name = typeof definition.solidity === "string"
    ? definition.solidity
    : definition.solidity[run]!;
  return { interface: new ethers.Interface(abi), name };
}

function sample_value(type: string): unknown {
  if (type === "address") return ACTOR;
  if (type === "bytes") return "0x1234";
  if (type === "uint8") return 3;
  if (type.startsWith("uint")) return 123_456_789n;
  if (type === "bool") return true;
  throw new Error(`no sample for ${type}`);
}

function sample_log(
  definition: EventDefinition,
  run: RunVersion,
  block = 25,
): ethers.Log {
  const { interface: iface, name } = iface_for(definition, run);
  const fragment = iface.getEvent(name)!;
  const args = fragment.inputs.map((input) => {
    if (input.name === "token") return ADDRESS;
    return sample_value(input.type);
  });
  const encoded = iface.encodeEventLog(fragment, args);
  return {
    address: definition.family === "wrapper"
      ? ethers.getAddress("0x100000000000000000000000000000000000000f")
      : definition.family === "position"
      ? ethers.getAddress("0x1000000000000000000000000000000000000004")
      : definition.family === "vault"
      ? ethers.getAddress("0x1000000000000000000000000000000000000008")
      : ethers.getAddress("0x1000000000000000000000000000000000000001"),
    topics: encoded.topics,
    data: encoded.data,
    blockNumber: block,
    blockHash: `0x${"ab".repeat(32)}`,
    transactionHash: `0x${"cd".repeat(32)}`,
    transactionIndex: 1,
    index: 7,
    logIndex: 7,
  } as unknown as ethers.Log;
}

Deno.test("event catalogue: every definition decodes an encoded log", () => {
  for (const definition of EVENT_DEFINITIONS) {
    const run: RunVersion = "v11c";
    const log = sample_log(definition, run);
    const result = decode_event_log(log, definition.family, run);
    assertEquals(result.matched, true, definition.type);
    if (!result.matched) continue;
    assertNotEquals(result.event, null, definition.type);
    assertEquals(result.event?.type, definition.type);
    assertEquals(result.event?.log_index, 7);
    assertEquals(result.event?.block_number, 25);
    if (definition.participants.length > 0) {
      assertNotEquals(Object.keys(result.event?.participants ?? {}).length, 0);
    }
  }
});

Deno.test("event catalogue: v11a FetchPol name maps to vault.fetch_pol", () => {
  const definition = event_definition("vault.fetch_pol")!;
  const log = sample_log(definition, "v11a");
  const result = decode_event_log(log, "vault", "v11a");
  assertEquals(result.matched, true);
  if (result.matched) assertEquals(result.event?.type, "vault.fetch_pol");
});

Deno.test("event catalogue: v11a dt_term normalizes to delta", () => {
  const log = sample_log(event_definition("pool.supply")!, "v11a");
  const result = decode_event_log(log, "pool", "v11a");
  assertEquals(result.matched, true);
  if (result.matched) {
    assertEquals(result.event?.fields.delta, "123456789");
    assertEquals(result.event?.amounts.map((a) => a.name), ["amount"]);
  }
});

Deno.test("event catalogue: transfer amount uses contract source", () => {
  const log = sample_log(event_definition("position.transfer")!, "v11c");
  const result = decode_event_log(log, "position", "v11c");
  assertEquals(result.matched, true);
  if (result.matched) {
    assertEquals(result.event?.amounts[0].source, "contract");
    assertEquals(result.event?.amounts[0].raw, "123456789");
  }
});

Deno.test("event catalogue: topics are available for selected types", () => {
  const topics = topics_for(["pool.supply", "pool.borrow"], "pool", "v11c");
  assertEquals(topics.length, 2);
  assertEquals(topics_for(["vault.deposit"], "pool", "v11c").length, 0);
});
