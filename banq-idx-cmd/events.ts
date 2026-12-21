import { ethers } from "ethers";

import { ArgumentError } from "../arg/types.ts";
import {
  decode_event_log,
  type DecodedEvent,
  event_definition,
  EVENT_TYPES,
  type EventDefinition,
  is_event_type,
  topics_for,
} from "../contract/events/event-catalogue.ts";
import { iso } from "../function/iso.ts";
import { ADDRESS_RX, POOL_NAME_RX } from "../function/validation.ts";
import type { Registry } from "../env/registry.ts";
import { type EventScanGroup, scan_events } from "../banq-idx/events/scan.ts";
import {
  EventSource,
  type ResolvedEventContract,
} from "../banq-idx/events/source.ts";
import { event_contracts_from_config } from "../banq-idx/events/manifest.ts";
import type { IdxArgs } from "./args.ts";
import type { IdxCommandResult, IdxContext } from "./types.ts";

export type IdxEventsData = {
  chain_id: number;
  query: {
    types: string[];
    pool: string | null;
    token: string | null;
    user: string | null;
    run: string;
    order: "asc" | "desc";
    limit: number;
    from_block: number;
    to_block: number;
    range_defaulted: boolean;
  };
  range: {
    from_block: number;
    to_block: number;
    from_block_time: string;
    to_block_time: string;
    anchor_block: number;
    anchor_hash: string;
    defaulted: boolean;
  };
  events: Record<string, unknown>[];
  page: {
    returned: number;
    limit: number;
    has_more: boolean;
  };
  scan: {
    complete: boolean;
    stopped_by: string;
    chunks: number;
    scanned_from_block: number | null;
    scanned_to_block: number | null;
    decode_failures: number;
  };
};

type ContractBatch = {
  family: ResolvedEventContract["family"];
  run: ResolvedEventContract["run"];
  contracts: ResolvedEventContract[];
};

function parse_time(value: string, name: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new ArgumentError(`invalid ${name} timestamp: ${value}`);
  }
  return ms;
}

function parse_address(value: string, name: string): string {
  if (!ADDRESS_RX.test(value)) {
    throw new ArgumentError(`invalid ${name} address: ${value}`);
  }
  try {
    return ethers.getAddress(value);
  } catch {
    throw new ArgumentError(`invalid ${name} address: ${value}`);
  }
}

function normalize_types(value: string[]): string[] {
  const types = value.length === 0 ? [...EVENT_TYPES] : value;
  for (const type of types) {
    if (!is_event_type(type)) {
      const valid = [...EVENT_TYPES].sort().join(", ");
      throw new ArgumentError(
        `invalid event type: ${type} (valid: ${valid})`,
      );
    }
  }
  return [...new Set(types)];
}

function resolve_token_arg(
  value: string,
  registry: Registry,
): string {
  const raw = value.trim();
  if (ADDRESS_RX.test(raw)) return parse_address(raw, "token");
  const address = registry.tokens.get(raw.toUpperCase());
  if (address === undefined) {
    const valid = [...registry.tokens.keys()].sort().join(", ");
    throw new ArgumentError(`unknown token: ${value} (valid: ${valid})`);
  }
  return ethers.getAddress(ethers.hexlify(ethers.toBeHex(address, 20)));
}

function add_contract_to_batch(
  batches: Map<string, ContractBatch>,
  contract: ResolvedEventContract,
): void {
  const key = `${contract.family}:${contract.run}`;
  const batch = batches.get(key);
  if (batch === undefined) {
    batches.set(key, {
      family: contract.family,
      run: contract.run,
      contracts: [contract],
    });
  } else {
    batch.contracts.push(contract);
  }
}

function make_groups(
  source: EventSource,
  contracts: ResolvedEventContract[],
  query: {
    types: string[];
    token: string | null;
    user: string | null;
  },
): {
  groups: EventScanGroup[];
  by_address: Map<string, ResolvedEventContract>;
} {
  const batches = new Map<string, ContractBatch>();
  const by_address = new Map<string, ResolvedEventContract>();
  for (const contract of contracts) {
    const topics = topics_for(query.types, contract.family, contract.run);
    if (topics.length === 0) continue;
    by_address.set(contract.address.toLowerCase(), contract);
    add_contract_to_batch(batches, contract);
  }
  const user_filter = query.user;
  const token_filter = query.token;
  const matches = (
    contract: ResolvedEventContract | undefined,
    event: DecodedEvent,
  ): boolean => {
    if (contract === undefined) return false;
    const definition: EventDefinition | undefined = event_definition(
      event.type,
    );
    if (definition === undefined) return false;
    if (user_filter !== null) {
      const matched = Object.values(event.participants).some((participant) =>
        participant.toLowerCase() === user_filter.toLowerCase()
      );
      if (!matched) return false;
    }
    if (token_filter !== null) {
      const market = source.market_token_of(event, contract);
      if (
        market === null ||
        market.toLowerCase() !== token_filter.toLowerCase()
      ) {
        return false;
      }
    }
    return true;
  };
  const groups: EventScanGroup[] = [];
  for (const [key, batch] of batches) {
    const addresses = [
      ...new Set(batch.contracts.map((contract) => contract.address)),
    ];
    groups.push({
      key,
      addresses,
      family: batch.family,
      topics: topics_for(query.types, batch.family, batch.run),
      decode: (log) => {
        const contract = by_address.get(String(log.address).toLowerCase());
        if (contract === undefined) return { matched: false };
        return decode_event_log(log, contract.family, contract.run);
      },
      accept: (event) =>
        matches(by_address.get(event.contract.toLowerCase()), event),
    });
  }
  return { groups, by_address };
}

function render_events(data: IdxEventsData): string {
  const lines = [
    `events: ${
      data.query.types.join(",")
    } range=${data.range.from_block}..${data.range.to_block} order=${data.query.order}`,
    `scan: returned=${data.page.returned} limit=${data.page.limit} complete=${data.scan.complete} chunks=${data.scan.chunks} decode_failures=${data.scan.decode_failures}`,
  ];
  for (let i = 0; i < data.events.length; i++) {
    const event = data.events[i];
    const block = event.block as { number?: number } | undefined;
    const transaction = event.transaction as { hash?: string } | undefined;
    const contract = event.contract as { address?: string } | undefined;
    lines.push(
      `${i + 1}. block ${block?.number ?? "?"} ${String(event.type ?? "?")} ${
        transaction?.hash ?? "?"
      } (${contract?.address ?? "?"})`,
    );
  }
  if (data.events.length === 0) lines.push("(no events in range)");
  return lines.join("\n");
}

export async function events(
  ctx: IdxContext,
  args: IdxArgs,
): Promise<IdxCommandResult> {
  const types = normalize_types(args.type);
  const pool = args.pool?.toUpperCase();
  if (pool !== undefined && !POOL_NAME_RX.test(pool)) {
    throw new ArgumentError(`invalid pool: ${args.pool}`);
  }
  const registry = args.token !== undefined
    ? await ctx.call(() => ctx.registry())
    : undefined;
  const token = args.token === undefined
    ? null
    : resolve_token_arg(args.token, registry!);
  const user = args.user === undefined
    ? null
    : parse_address(args.user, "user");
  const order = args.order ?? "desc";
  const limit = args.limit ?? 25;
  if (limit > 100) {
    throw new ArgumentError(`invalid limit: ${limit} (expected 1..100)`);
  }
  const from_ms = args.from === undefined
    ? undefined
    : parse_time(args.from, "from");
  const to_ms = args.to === undefined ? undefined : parse_time(args.to, "to");

  const event_config = ctx.config.events;
  const source = new EventSource({
    provider: ctx.provider,
    chain_id: ctx.chain_id,
    run: ctx.run,
    registry: ctx.registry,
    manifest: event_contracts_from_config(ctx.config),
    chunk_blocks: event_config?.chunk_blocks,
    chunk_blocks_max: event_config?.chunk_blocks_max,
    max_blocks: args.max_blocks ?? event_config?.max_blocks,
    deadline_ms: args.timeout ?? event_config?.deadline_ms,
    request_timeout_ms: event_config?.request_timeout_ms,
    window_days: event_config?.window_days,
    now: ctx.now,
  });
  const range = await ctx.call(() =>
    source.resolve_range({
      from_ms,
      to_ms,
      from_block: args.from_block,
      to_block: args.to_block,
    })
  );
  const contracts = await ctx.call(() =>
    source.contracts_for(types, { pool, run: ctx.run })
  );
  if (contracts.length === 0) {
    throw new ArgumentError(
      `no event contracts found for pool=${pool ?? "*"} run=${ctx.run}`,
    );
  }
  const relevant = token === null ? contracts : contracts.filter((contract) => {
    if (contract.family === "pool") return true;
    const market = contract.family === "position"
      ? contract.market_token
      : contract.asset;
    return market?.toLowerCase() === token.toLowerCase();
  });
  const { groups, by_address } = make_groups(source, relevant, {
    types,
    token,
    user,
  });
  if (groups.length === 0) {
    throw new ArgumentError("no event contract types match the query");
  }
  const query = {
    types,
    pool: pool ?? null,
    token,
    user,
    run: ctx.run,
    order,
    limit,
    from_block: range.from_block,
    to_block: range.to_block,
    range_defaulted: range.range_defaulted,
  };
  const start = order === "desc"
    ? { block: range.to_block }
    : { block: range.from_block };
  const scan = await scan_events({
    provider: ctx.provider,
    groups,
    from_block: query.from_block,
    to_block: query.to_block,
    direction: order,
    start,
    limit,
    chunk_blocks: source.chunk_blocks,
    chunk_tuner: source.chunk_tuner,
    max_blocks: source.max_blocks,
    deadline_ms: source.deadline_ms,
    request_timeout_ms: source.request_timeout_ms,
    now: source.now,
  });
  const enriched = await ctx.call(() =>
    source.enrich_page(scan.hits, by_address)
  );
  const from_block_info = await ctx.call(() =>
    source.read_block(query.from_block)
  );
  const to_block_info = await ctx.call(() => source.read_block(query.to_block));
  const data: IdxEventsData = {
    chain_id: ctx.chain_id,
    query,
    range: {
      from_block: query.from_block,
      to_block: query.to_block,
      from_block_time: iso(from_block_info.timestamp),
      to_block_time: iso(to_block_info.timestamp),
      anchor_block: range.anchor.number,
      anchor_hash: range.anchor.hash,
      defaulted: query.range_defaulted,
    },
    events: enriched,
    page: {
      returned: enriched.length,
      limit,
      has_more: scan.next !== null,
    },
    scan: {
      complete: scan.next === null,
      stopped_by: scan.stopped,
      chunks: scan.chunks,
      scanned_from_block: scan.scanned_from,
      scanned_to_block: scan.scanned_to,
      decode_failures: scan.decode_failures,
    },
  };
  return {
    data: data as unknown as Record<string, unknown>,
    text: render_events(data),
  };
}
