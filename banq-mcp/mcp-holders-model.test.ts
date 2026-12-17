import { assertEquals } from "@std/assert";
import {
  apply_event,
  decode_transfer,
  empty_snapshot,
  sorted_holders,
  sum_holdings,
  type TransferEvent,
} from "./mcp-holders-model.ts";

Deno.test("holders model: empty snapshot starts indexing/partial", () => {
  const snapshot = empty_snapshot("0xabc", "idle");
  assertEquals(snapshot.status, "idle");
  assertEquals(snapshot.partial, true);
  assertEquals(snapshot.holders, null);
});

Deno.test("holders model: apply transfer updates balances and sorts", () => {
  const balances = new Map<string, bigint>();
  const a = "0x0000000000000000000000000000000000000001";
  const b = "0x0000000000000000000000000000000000000002";
  const mint: TransferEvent = {
    key: "tx:0",
    block: 1,
    from: null,
    to: a,
    value: 100n,
  };
  const transfer: TransferEvent = {
    key: "tx:1",
    block: 2,
    from: a,
    to: b,
    value: 40n,
  };
  apply_event(balances, mint, 1n);
  apply_event(balances, transfer, 1n);
  const holders = sorted_holders(balances);
  assertEquals(holders, [
    { address: a, quantity: 60n },
    { address: b, quantity: 40n },
  ]);
  assertEquals(sum_holdings(holders), 100n);
  // Reverting the transfer restores the original balance (and drops zero holders).
  apply_event(balances, transfer, -1n);
  assertEquals(balances.get(a), 100n);
  assertEquals(balances.has(b), false);
});

Deno.test("holders model: decode_transfer ignores zero value", () => {
  const log = {
    topics: [],
    data: "0x",
    blockNumber: 1,
    index: 0,
    transactionHash: "0x",
  } as unknown as Parameters<typeof decode_transfer>[0];
  assertEquals(decode_transfer(log), null);
});
