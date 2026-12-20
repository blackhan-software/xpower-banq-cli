import { ethers } from "ethers";

import { is_zero_address } from "../../function/validation.ts";
import type { IndexFailure } from "../engine/error.ts";

export type RawHolder = {
  address: string;
  quantity: bigint;
};

const TRANSFER_IFACE = new ethers.Interface([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
export const TRANSFER_TOPIC = TRANSFER_IFACE.getEvent("Transfer")!.topicHash;
export type HolderIndexStatus = "idle" | "indexing" | "ready" | "error";

export type HolderIndexPhase =
  | "queued"
  | "resolving_deploy"
  | "scanning"
  | "verifying"
  | "ready"
  | "stale"
  | "error";

export type HolderIndexFailure = IndexFailure;

export type HolderIndexSnapshot = {
  address: string;
  status: HolderIndexStatus;
  phase: HolderIndexPhase | null;
  partial: boolean;
  stale: boolean;
  from_block: number | null;
  deploy_block: number | null;
  indexed_to: number | null;
  head_block: number | null;
  holders: RawHolder[] | null;
  holder_count: number | null;
  total_supplied: string | null;
  updated_at: string | null;
  last_error: HolderIndexFailure | null;
};

export type TransferEvent = {
  key: string;
  block: number;
  from: string | null;
  to: string | null;
  value: bigint;
};

export function empty_snapshot(
  address: string,
  status: HolderIndexStatus,
): HolderIndexSnapshot {
  return {
    address,
    status,
    phase: null,
    partial: true,
    stale: false,
    from_block: null,
    deploy_block: null,
    indexed_to: null,
    head_block: null,
    holders: null,
    holder_count: null,
    total_supplied: null,
    updated_at: null,
    last_error: null,
  };
}

export function decode_transfer(log: ethers.Log): TransferEvent | null {
  try {
    const parsed = TRANSFER_IFACE.parseLog({
      topics: log.topics as string[],
      data: log.data,
    });
    if (parsed === null) return null;
    const raw_from = String(parsed.args[0]);
    const raw_to = String(parsed.args[1]);
    const from = is_zero_address(raw_from) ? null : ethers.getAddress(raw_from);
    const to = is_zero_address(raw_to) ? null : ethers.getAddress(raw_to);
    const value = BigInt(parsed.args[2]);
    if (value === 0n) return null;
    const block = Number(log.blockNumber);
    const index = Number(log.index ?? 0);
    const tx = String(log.transactionHash ?? "");
    return {
      key: `${tx}:${index}`,
      block,
      from,
      to,
      value,
    };
  } catch {
    return null;
  }
}

export function update_balance(
  balances: Map<string, bigint>,
  address: string,
  delta: bigint,
): void {
  const next = (balances.get(address) ?? 0n) + delta;
  if (next === 0n) {
    balances.delete(address);
  } else {
    balances.set(address, next);
  }
}

export function apply_event(
  balances: Map<string, bigint>,
  event: TransferEvent,
  sign: bigint,
): void {
  const value = event.value * sign;
  if (event.from !== null) {
    update_balance(balances, event.from, -value);
  }
  if (event.to !== null) {
    update_balance(balances, event.to, value);
  }
}

export function sorted_holders(balances: Map<string, bigint>): RawHolder[] {
  return [...balances.entries()]
    .filter(([, quantity]) => quantity > 0n)
    .map(([address, quantity]) => ({ address, quantity }))
    .sort((a, b) => {
      if (a.quantity !== b.quantity) return a.quantity > b.quantity ? -1 : 1;
      return a.address.localeCompare(b.address);
    });
}

export function sum_holdings(holders: RawHolder[]): bigint {
  return holders.reduce((sum, holder) => sum + holder.quantity, 0n);
}
