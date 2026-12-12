import { ethers } from "ethers";

import type { RunVersion } from "../../arg/types.ts";
import { pool_abi, position_abi, vault_abi } from "../abi/abis.ts";

export type EventFamily = "pool" | "position" | "vault" | "wrapper";

export type AmountSource = "event" | "asset" | "contract";

export type EventAmountSpec = {
  name: string;
  source: AmountSource;
};

export type EventFieldSpec = {
  name: string;
  args: string[];
};

export type EventDefinition = {
  type: string;
  family: EventFamily;
  description: string;
  /** Solidity event name; a map is used when a version renamed it. */
  solidity: string | Partial<Record<RunVersion, string>>;
  participants: string[];
  amounts: EventAmountSpec[];
  fields: EventFieldSpec[];
  /** Where the market token comes from. */
  market_token: "event" | "asset" | "manifest";
};

export type DecodedAmount = {
  name: string;
  raw: string;
  source: AmountSource;
  token_address: string | null;
};

export type DecodedEvent = {
  type: string;
  family: EventFamily;
  run: RunVersion;
  contract: string;
  block_number: number;
  block_hash: string | null;
  tx_hash: string;
  tx_index: number | null;
  log_index: number;
  participants: Record<string, string>;
  token_address: string | null;
  fields: Record<string, string | number | boolean>;
  amounts: DecodedAmount[];
};

export type EventDecodeOutcome =
  | { matched: false }
  | { matched: true; event: DecodedEvent | null; error: string | null };

export type EventContractFamily = EventFamily;

const WRAPPER_ABI = [
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
];

const RUNS: RunVersion[] = ["v11a", "v11b", "v11c"];

function all_runs(name: string): Partial<Record<RunVersion, string>> {
  return { v11a: name, v11b: name, v11c: name };
}

export const EVENT_DEFINITIONS: readonly EventDefinition[] = [
  {
    type: "pool.supply",
    family: "pool",
    description: "Supply into a pool.",
    solidity: all_runs("Supply"),
    participants: ["user"],
    amounts: [
      { name: "assets", source: "event" },
      { name: "amount", source: "event" },
    ],
    fields: [{ name: "delta", args: ["delta", "dt_term"] }],
    market_token: "event",
  },
  {
    type: "pool.borrow",
    family: "pool",
    description: "Borrow from a pool.",
    solidity: all_runs("Borrow"),
    participants: ["user", "flash"],
    amounts: [
      { name: "assets", source: "event" },
      { name: "amount", source: "event" },
    ],
    fields: [{ name: "delta", args: ["delta", "dt_term"] }],
    market_token: "event",
  },
  {
    type: "pool.redeem",
    family: "pool",
    description: "Redeem a supply position.",
    solidity: all_runs("Redeem"),
    participants: ["user"],
    amounts: [
      { name: "assets", source: "event" },
      { name: "amount", source: "event" },
    ],
    fields: [],
    market_token: "event",
  },
  {
    type: "pool.settle",
    family: "pool",
    description: "Settle a borrow position.",
    solidity: all_runs("Settle"),
    participants: ["user"],
    amounts: [
      { name: "assets", source: "event" },
      { name: "amount", source: "event" },
    ],
    fields: [],
    market_token: "event",
  },
  {
    type: "pool.liquidate",
    family: "pool",
    description:
      "Liquidate a borrow position. The event carries no amount or token.",
    solidity: all_runs("Liquidate"),
    participants: ["user", "victim"],
    amounts: [],
    fields: [{ name: "partial_exp", args: ["partial_exp"] }],
    market_token: "event",
  },
  {
    type: "pool.lock_supply",
    family: "pool",
    description: "Lock a supply position.",
    solidity: all_runs("LockSupply"),
    participants: ["user"],
    amounts: [{ name: "amount", source: "event" }],
    fields: [{ name: "delta", args: ["delta", "dt_term"] }],
    market_token: "event",
  },
  {
    type: "pool.lock_borrow",
    family: "pool",
    description: "Lock a borrow position.",
    solidity: all_runs("LockBorrow"),
    participants: ["user"],
    amounts: [{ name: "amount", source: "event" }],
    fields: [{ name: "delta", args: ["delta", "dt_term"] }],
    market_token: "event",
  },
  {
    type: "pool.roll_supply",
    family: "pool",
    description: "Roll a supply position.",
    solidity: all_runs("RollSupply"),
    participants: ["user"],
    amounts: [{ name: "rolled", source: "event" }],
    fields: [{ name: "delta", args: ["delta", "dt_term"] }],
    market_token: "event",
  },
  {
    type: "pool.roll_borrow",
    family: "pool",
    description: "Roll a borrow position.",
    solidity: all_runs("RollBorrow"),
    participants: ["user"],
    amounts: [{ name: "rolled", source: "event" }],
    fields: [{ name: "delta", args: ["delta", "dt_term"] }],
    market_token: "event",
  },
  {
    type: "position.transfer",
    family: "position",
    description: "Transfer a supply or borrow position token.",
    solidity: all_runs("Transfer"),
    participants: ["from", "to"],
    amounts: [{ name: "value", source: "contract" }],
    fields: [],
    market_token: "manifest",
  },
  {
    type: "vault.deposit",
    family: "vault",
    description: "Deposit into a vault.",
    solidity: all_runs("Deposit"),
    participants: ["sender", "owner"],
    amounts: [
      { name: "assets", source: "asset" },
      { name: "shares", source: "contract" },
    ],
    fields: [],
    market_token: "asset",
  },
  {
    type: "vault.withdraw",
    family: "vault",
    description: "Withdraw from a vault.",
    solidity: all_runs("Withdraw"),
    participants: ["sender", "receiver", "owner"],
    amounts: [
      { name: "assets", source: "asset" },
      { name: "shares", source: "contract" },
    ],
    fields: [],
    market_token: "asset",
  },
  {
    type: "vault.fetch_pol",
    family: "vault",
    description: "Fetch protocol-owned liquidity from a vault.",
    solidity: {
      v11a: "HarvestPols",
      v11b: "FetchPol",
      v11c: "FetchPol",
    },
    participants: ["target"],
    amounts: [{ name: "amount", source: "asset" }],
    fields: [],
    market_token: "asset",
  },
  {
    type: "wrapper.deposit",
    family: "wrapper",
    description: "Deposit assets into an ERC-4626 wrapper.",
    solidity: all_runs("Deposit"),
    participants: ["sender", "owner"],
    amounts: [
      { name: "assets", source: "asset" },
      { name: "shares", source: "contract" },
    ],
    fields: [],
    market_token: "asset",
  },
  {
    type: "wrapper.withdraw",
    family: "wrapper",
    description: "Withdraw assets from an ERC-4626 wrapper.",
    solidity: all_runs("Withdraw"),
    participants: ["sender", "receiver", "owner"],
    amounts: [
      { name: "assets", source: "asset" },
      { name: "shares", source: "contract" },
    ],
    fields: [],
    market_token: "asset",
  },
  {
    type: "wrapper.transfer",
    family: "wrapper",
    description: "Transfer wrapper shares.",
    solidity: all_runs("Transfer"),
    participants: ["from", "to"],
    amounts: [{ name: "value", source: "contract" }],
    fields: [],
    market_token: "asset",
  },
];

export const EVENT_TYPES: readonly string[] = EVENT_DEFINITIONS.map((d) =>
  d.type
);

const DEFINITIONS_BY_TYPE = new Map(
  EVENT_DEFINITIONS.map((definition) => [definition.type, definition]),
);

export function event_definition(type: string): EventDefinition | undefined {
  return DEFINITIONS_BY_TYPE.get(type);
}

function interface_for(family: EventFamily, run: RunVersion): ethers.Interface {
  switch (family) {
    case "pool":
      return new ethers.Interface(pool_abi(run));
    case "position":
      return new ethers.Interface(position_abi(run));
    case "vault":
      return new ethers.Interface(vault_abi(run));
    case "wrapper":
      return new ethers.Interface(WRAPPER_ABI);
  }
}

function solidity_name(
  definition: EventDefinition,
  run: RunVersion,
): string | null {
  if (typeof definition.solidity === "string") return definition.solidity;
  return definition.solidity[run] ?? null;
}

type TopicEntry = {
  definition: EventDefinition;
  name: string;
};

function build_topic_index(): Map<string, Map<string, TopicEntry>> {
  const index = new Map<string, Map<string, TopicEntry>>();
  for (const family of ["pool", "position", "vault", "wrapper"] as const) {
    for (const run of RUNS) {
      const iface = interface_for(family, run);
      const entries = new Map<string, TopicEntry>();
      for (const definition of EVENT_DEFINITIONS) {
        if (definition.family !== family) continue;
        const name = solidity_name(definition, run);
        if (name === null) continue;
        const fragment = iface.getEvent(name);
        if (fragment === null) continue;
        entries.set(fragment.topicHash, { definition, name });
      }
      index.set(`${family}:${run}`, entries);
    }
  }
  return index;
}

const TOPIC_INDEX = build_topic_index();
const INTERFACES = new Map<string, ethers.Interface>();

function interface_for_cached(
  family: EventFamily,
  run: RunVersion,
): ethers.Interface {
  const key = `${family}:${run}`;
  const found = INTERFACES.get(key);
  if (found !== undefined) return found;
  const iface = interface_for(family, run);
  INTERFACES.set(key, iface);
  return iface;
}

export function topics_for(
  types: readonly string[],
  family: EventFamily,
  run: RunVersion,
): string[] {
  const entries = TOPIC_INDEX.get(`${family}:${run}`);
  if (entries === undefined) return [];
  const topics = new Set<string>();
  for (const type of types) {
    const definition = DEFINITIONS_BY_TYPE.get(type);
    if (definition === undefined || definition.family !== family) continue;
    const name = solidity_name(definition, run);
    if (name === null) continue;
    const fragment = interface_for_cached(family, run).getEvent(name);
    if (fragment !== null) topics.add(fragment.topicHash);
  }
  return [...topics];
}

function address_of(value: unknown): string {
  const text = String(value);
  try {
    return ethers.getAddress(text);
  } catch {
    return text;
  }
}

function scalar_of(value: unknown): string | number | boolean {
  if (typeof value === "bigint") return value.toString();
  if (
    typeof value === "string" || typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return String(value);
}

function arg_of(args: ethers.Result, name: string): unknown {
  const named = (args as unknown as Record<string, unknown>)[name];
  return named;
}

/**
 * Decode one raw log against a known contract family and run.
 *
 * A topic that belongs to the family but fails ABI decoding is reported as a
 * matched failure so a query never silently treats it as a non-event.
 */
export function decode_event_log(
  log: ethers.Log,
  family: EventFamily,
  run: RunVersion,
): EventDecodeOutcome {
  const topic = log.topics[0];
  if (topic === undefined) return { matched: false };
  const entries = TOPIC_INDEX.get(`${family}:${run}`);
  if (entries === undefined) return { matched: false };
  const entry = entries.get(topic);
  if (entry === undefined) return { matched: false };
  const iface = interface_for_cached(family, run);
  let parsed: ethers.LogDescription | null;
  try {
    parsed = iface.parseLog({
      topics: log.topics as string[],
      data: log.data,
    });
  } catch (e) {
    return {
      matched: true,
      event: null,
      error: e instanceof Error ? e.message : String(e),
    };
  }
  if (parsed === null || parsed.name !== entry.name) {
    return {
      matched: true,
      event: null,
      error: "log did not match the catalogued event",
    };
  }

  const definition = entry.definition;
  const args = parsed.args;
  const participants: Record<string, string> = {};
  for (const name of definition.participants) {
    const value = arg_of(args, name);
    if (value === undefined) continue;
    participants[name] = address_of(value);
  }

  const token_arg = arg_of(args, "token");
  const token_address = token_arg === undefined ? null : address_of(token_arg);

  const amounts: DecodedAmount[] = [];
  for (const spec of definition.amounts) {
    const value = arg_of(args, spec.name);
    if (value === undefined) continue;
    amounts.push({
      name: spec.name,
      raw: BigInt(value as bigint | string).toString(),
      source: spec.source,
      token_address: spec.source === "event" ? token_address : null,
    });
  }

  const fields: Record<string, string | number | boolean> = {};
  for (const spec of definition.fields) {
    for (const arg of spec.args) {
      const value = arg_of(args, arg);
      if (value === undefined) continue;
      fields[spec.name] = scalar_of(value);
      break;
    }
  }

  const block_number = Number(log.blockNumber);
  const tx_hash = String(log.transactionHash ?? "");
  const log_index = Number(log.index ?? 0);
  const tx_index_raw = (log as unknown as { transactionIndex?: number })
    .transactionIndex;
  const tx_index = tx_index_raw === undefined ? null : Number(tx_index_raw);
  const block_hash_raw = (log as unknown as { blockHash?: string }).blockHash;

  return {
    matched: true,
    event: {
      type: definition.type,
      family,
      run,
      contract: address_of(log.address),
      block_number,
      block_hash: block_hash_raw ? String(block_hash_raw) : null,
      tx_hash,
      tx_index,
      log_index,
      participants,
      token_address,
      fields,
      amounts,
    },
    error: null,
  };
}

export function event_catalog_entry(
  definition: EventDefinition,
): Record<string, unknown> {
  const versions: Record<string, string> = {};
  for (const run of RUNS) {
    const name = solidity_name(definition, run);
    if (name !== null) versions[run] = name;
  }
  return {
    type: definition.type,
    family: definition.family,
    description: definition.description,
    versions,
    participants: definition.participants,
    fields: definition.fields.map((field) => ({
      name: field.name,
      args: field.args,
    })),
    amounts: definition.amounts.map((amount) => ({
      name: amount.name,
      source: amount.source,
    })),
    market_token: definition.market_token,
  };
}

export function is_event_type(value: string): boolean {
  return DEFINITIONS_BY_TYPE.has(value);
}
