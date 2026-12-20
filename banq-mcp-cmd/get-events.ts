import { ethers } from "ethers";

import type { RunVersion } from "../arg/types.ts";
import {
  decode_event_log,
  type DecodedEvent,
  event_definition,
  EVENT_TYPES,
  type EventDefinition,
  topics_for,
} from "../contract/events/event-catalogue.ts";
import {
  type EventScanGroup,
  scan_events,
} from "../contract/events/event-scan.ts";
import type { McpError } from "../banq-mcp/mcp-errors.ts";
import {
  decode_cursor,
  encode_cursor,
  type EventCursorPayload,
  type NormalizedEventQuery,
} from "../banq-mcp/mcp-event-cursor.ts";
import type { ResolvedEventContract } from "../banq-mcp/mcp-events.ts";
import { ADDRESS_RX } from "../function/validation.ts";
import { define_tool } from "./tool/define.ts";
import { tool_error } from "./prompts/errors.ts";
import { render_get_events } from "./prompts/summary.ts";
import type { McpContext } from "./types.ts";

const TOOL_TIMEOUT_MS = 20_000;
const DISCOVERY_BUDGET_MS = 8_000;
const ENRICH_RESERVE_MS = 4_000;
const RFC3339 =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export type GetEventsArgs = {
  types?: string[];
  pool?: string;
  token?: string;
  user?: string;
  run?: RunVersion;
  from?: string;
  to?: string;
  from_block?: number;
  to_block?: number;
  order?: "asc" | "desc";
  limit?: number;
  cursor?: string;
};

type EventRequest = {
  query: NormalizedEventQuery;
  anchor: EventCursorPayload["anchor"];
  position: EventCursorPayload["position"];
};

type EventGroups = {
  groups: EventScanGroup[];
  by_address: Map<string, ResolvedEventContract>;
};

type ContractBatch = {
  family: ResolvedEventContract["family"];
  run: ResolvedEventContract["run"];
  contracts: ResolvedEventContract[];
};

function parse_time(value: string, name: string): number {
  if (!RFC3339.test(value)) {
    throw tool_error("invalid_argument", "timestamp_format", { name });
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw tool_error("invalid_argument", "timestamp_invalid", { name });
  }
  return parsed;
}

function address_arg(value: string, name: string): string {
  if (!ADDRESS_RX.test(value)) {
    throw tool_error("invalid_argument", "address_not_evm", { name });
  }
  try {
    return ethers.getAddress(value);
  } catch {
    throw tool_error("invalid_argument", "address_invalid", { name });
  }
}

async function token_arg(ctx: McpContext, value: string): Promise<string> {
  const wanted = value.trim();
  if (ADDRESS_RX.test(wanted)) return address_arg(wanted, "token");
  const reg = await ctx.registry();
  const address = reg.tokens.get(wanted.toUpperCase());
  if (address === undefined) {
    const valid = [...reg.tokens.keys()].sort().join(", ");
    throw tool_error("invalid_argument", "unknown_token", {
      token: value,
      valid,
    });
  }
  return ethers.getAddress(ethers.hexlify(ethers.toBeHex(address, 20)));
}

function normalize_types(value: string[] | undefined): string[] {
  if (value === undefined) return [...EVENT_TYPES];
  if (value.length === 0) {
    throw tool_error("invalid_argument", "types_empty", {});
  }
  return [...new Set(value)];
}

function query_has_other_args(args: GetEventsArgs): boolean {
  return Object.entries(args).some(([key, value]) =>
    key !== "cursor" && value !== undefined
  );
}

async function new_query(
  ctx: McpContext,
  args: GetEventsArgs,
): Promise<
  { query: NormalizedEventQuery; anchor: EventCursorPayload["anchor"] }
> {
  const types = normalize_types(args.types);
  const limit = args.limit ?? 25;
  const order = args.order ?? "desc";
  const pool = args.pool?.toUpperCase();
  const token = args.token === undefined
    ? undefined
    : await token_arg(ctx, args.token);
  const user = args.user === undefined
    ? undefined
    : address_arg(args.user, "user");
  const from_ms = args.from === undefined
    ? undefined
    : parse_time(args.from, "from");
  const to_ms = args.to === undefined ? undefined : parse_time(args.to, "to");
  const from_block = args.from_block;
  const to_block = args.to_block;

  const range = await ctx.events.resolve_range({
    from_ms,
    to_ms,
    from_block,
    to_block,
  });
  return {
    query: {
      types,
      pool,
      token,
      user,
      run: args.run,
      from_block: range.from_block,
      to_block: range.to_block,
      order,
      limit,
      range_defaulted: range.range_defaulted,
    },
    anchor: { block: range.anchor.number, hash: range.anchor.hash },
  };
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

function event_matches_query(
  ctx: McpContext,
  query: NormalizedEventQuery,
  by_address: Map<string, ResolvedEventContract>,
  event: DecodedEvent,
): boolean {
  const definition: EventDefinition | undefined = event_definition(
    event.type,
  );
  if (definition === undefined) return false;
  if (query.user !== undefined) {
    const matched = Object.values(event.participants).some((participant) =>
      participant.toLowerCase() === query.user!.toLowerCase()
    );
    if (!matched) return false;
  }
  if (query.token !== undefined) {
    const contract = by_address.get(event.contract.toLowerCase());
    if (contract === undefined) return false;
    const market = ctx.events.market_token_of(event, contract);
    if (
      market === null ||
      market.toLowerCase() !== query.token.toLowerCase()
    ) {
      return false;
    }
  }
  return true;
}

function make_groups(
  ctx: McpContext,
  contracts: ResolvedEventContract[],
  query: NormalizedEventQuery,
): EventGroups {
  const batches = new Map<string, ContractBatch>();
  const by_address = new Map<string, ResolvedEventContract>();
  for (const contract of contracts) {
    const topics = topics_for(query.types, contract.family, contract.run);
    if (topics.length === 0) continue;
    by_address.set(contract.address.toLowerCase(), contract);
    add_contract_to_batch(batches, contract);
  }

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
      accept: (event) => event_matches_query(ctx, query, by_address, event),
    });
  }
  return { groups, by_address };
}

function timeout_after<T>(
  promise: Promise<T>,
  ms: number,
  make_error: () => McpError,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(make_error()),
        Math.max(1, ms),
      );
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function resolve_event_request(
  ctx: McpContext,
  args: GetEventsArgs,
): Promise<EventRequest> {
  if (args.cursor !== undefined) {
    if (query_has_other_args(args)) {
      throw tool_error("invalid_argument", "cursor_exclusive", {});
    }
    const decoded = decode_cursor(args.cursor, ctx.chain_id);
    await timeout_after(
      ctx.events.verify_anchor(
        decoded.anchor.block,
        decoded.anchor.hash,
      ),
      DISCOVERY_BUDGET_MS,
      () => tool_error("timeout", "timeout_anchor_verification", {}),
    );
    return {
      query: decoded.query,
      anchor: decoded.anchor,
      position: decoded.position,
    };
  }
  const default_lower = args.from === undefined &&
    args.from_block === undefined;
  const created = await timeout_after(
    new_query(ctx, args),
    ctx.events.range_resolution_ms,
    () =>
      default_lower
        ? tool_error(
          "timeout",
          "timeout_default_range_resolution",
          {},
        )
        : tool_error("timeout", "timeout_time_range_resolution", {}),
  );
  const position = created.query.order === "desc"
    ? { block: created.query.to_block }
    : { block: created.query.from_block };
  return {
    query: created.query,
    anchor: created.anchor,
    position,
  };
}

async function resolve_event_groups(
  ctx: McpContext,
  query: NormalizedEventQuery,
): Promise<EventGroups> {
  const contracts = await timeout_after(
    ctx.events.contracts_for(query.types, {
      pool: query.pool,
      run: query.run,
    }),
    DISCOVERY_BUDGET_MS,
    () => tool_error("timeout", "timeout_contract_lookup", {}),
  );
  if (contracts.length === 0) {
    throw tool_error("not_found", "events_no_contracts", {
      pool: query.pool,
      run: query.run,
    });
  }

  const relevant = query.token === undefined
    ? contracts
    : contracts.filter((contract) => {
      if (contract.family === "pool") return true;
      const market = contract.family === "position"
        ? contract.market_token
        : contract.asset;
      return market?.toLowerCase() === query.token!.toLowerCase();
    });
  const { groups, by_address } = make_groups(ctx, relevant, query);
  if (groups.length === 0) {
    throw tool_error("not_found", "events_no_contract_types", {});
  }
  return { groups, by_address };
}

async function build_events_response(
  ctx: McpContext,
  query: NormalizedEventQuery,
  anchor: EventCursorPayload["anchor"],
  scan: Awaited<ReturnType<typeof scan_events>>,
  events: Awaited<ReturnType<McpContext["events"]["enrich_page"]>>,
) {
  const next_cursor = scan.next === null ? null : encode_cursor({
    v: 1,
    chain_id: ctx.chain_id,
    query,
    anchor,
    position: scan.next,
  });

  const from_block = await ctx.events.read_block(query.from_block);
  const to_block = await ctx.events.read_block(query.to_block);
  const complete = scan.next === null;
  const query_echo = {
    types: query.types,
    pool: query.pool ?? null,
    token: query.token ?? null,
    user: query.user ?? null,
    run: query.run ?? null,
    order: query.order,
    limit: query.limit,
    from_block: query.from_block,
    to_block: query.to_block,
    range_defaulted: query.range_defaulted,
  };

  return {
    chain_id: ctx.chain_id,
    query: query_echo,
    range: {
      from_block: query.from_block,
      to_block: query.to_block,
      from_block_time: new Date(from_block.timestamp * 1000).toISOString(),
      to_block_time: new Date(to_block.timestamp * 1000).toISOString(),
      anchor_block: anchor.block,
      anchor_hash: anchor.hash,
      defaulted: query.range_defaulted,
    },
    events,
    page: {
      returned: events.length,
      limit: query.limit,
      next_cursor,
    },
    scan: {
      complete,
      stopped_by: scan.stopped,
      chunks: scan.chunks,
      scanned_from_block: scan.scanned_from,
      scanned_to_block: scan.scanned_to,
      decode_failures: scan.decode_failures,
    },
  };
}

/**
 * `get_events` — decoded historical protocol activity.
 */
export async function get_events(
  ctx: McpContext,
  args: GetEventsArgs,
) {
  return await ctx.call(async () => {
    ctx.holders_index.pause();
    ctx.roles_index.pause();
    try {
      const started = ctx.events.now();
      const { query, anchor, position } = await resolve_event_request(
        ctx,
        args,
      );
      const { groups, by_address } = await resolve_event_groups(ctx, query);

      const remaining_scan = TOOL_TIMEOUT_MS - ENRICH_RESERVE_MS -
        (ctx.events.now() - started);
      if (remaining_scan <= 0) {
        throw tool_error("timeout", "timeout_budget_exhausted", {});
      }
      const scan = await scan_events({
        provider: ctx.provider,
        groups,
        from_block: query.from_block,
        to_block: query.to_block,
        direction: query.order,
        start: position,
        limit: query.limit,
        chunk_blocks: ctx.events.chunk_blocks,
        chunk_tuner: ctx.events.chunk_tuner,
        max_blocks: ctx.events.max_blocks,
        deadline_ms: Math.min(ctx.events.deadline_ms, remaining_scan),
        request_timeout_ms: ctx.events.request_timeout_ms,
        now: ctx.events.now,
      });

      const remaining_enrich = TOOL_TIMEOUT_MS -
        (ctx.events.now() - started);
      const events = await timeout_after(
        ctx.events.enrich_page(scan.hits, by_address),
        Math.max(1, remaining_enrich),
        () => tool_error("timeout", "timeout_enrichment", {}),
      );
      return await build_events_response(ctx, query, anchor, scan, events);
    } finally {
      ctx.roles_index.resume();
      ctx.holders_index.resume();
    }
  }, TOOL_TIMEOUT_MS);
}

export const get_events_tool = define_tool({
  run: get_events,
  render: render_get_events,
});
