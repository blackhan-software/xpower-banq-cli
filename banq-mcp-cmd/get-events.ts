import { ethers } from "ethers";

import type { RunVersion } from "../arg/types.ts";
import {
  decode_event_log,
  event_definition,
  EVENT_TYPES,
  type EventDefinition,
  is_event_type,
  topics_for,
} from "../contract/events/event-catalogue.ts";
import {
  type EventScanGroup,
  scan_events,
} from "../contract/events/event-scan.ts";
import { McpError } from "../banq-mcp/mcp-errors.ts";
import {
  decode_cursor,
  encode_cursor,
  type EventCursorPayload,
  type NormalizedEventQuery,
} from "../banq-mcp/mcp-event-cursor.ts";
import type { ResolvedEventContract } from "../banq-mcp/mcp-events.ts";
import type { McpContext, ToolOutput } from "./types.ts";

const TOOL_TIMEOUT_MS = 20_000;
const DISCOVERY_BUDGET_MS = 8_000;
const RANGE_RESOLUTION_BUDGET_MS = 10_000;
const ENRICH_RESERVE_MS = 4_000;
const RFC3339 =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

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

function parse_time(value: string, name: string): number {
  if (!RFC3339.test(value)) {
    throw new McpError(
      "invalid_argument",
      `${name} must be an RFC 3339 timestamp with a timezone`,
    );
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new McpError("invalid_argument", `${name} is not a valid timestamp`);
  }
  return parsed;
}

function block_bound(
  value: number | undefined,
  name: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 0) {
    throw new McpError(
      "invalid_argument",
      `${name} must be a non-negative integer`,
    );
  }
  return value;
}

function address_arg(value: string, name: string): string {
  if (!ADDRESS.test(value)) {
    throw new McpError("invalid_argument", `${name} must be an EVM address`);
  }
  try {
    return ethers.getAddress(value);
  } catch {
    throw new McpError("invalid_argument", `${name} is not a valid address`);
  }
}

async function token_arg(ctx: McpContext, value: string): Promise<string> {
  const wanted = value.trim();
  if (ADDRESS.test(wanted)) return address_arg(wanted, "token");
  const reg = await ctx.registry();
  const address = reg.tokens.get(wanted.toUpperCase());
  if (address === undefined) {
    const valid = [...reg.tokens.keys()].sort().join(", ");
    throw new McpError(
      "invalid_argument",
      `unknown token: ${value} (valid: ${valid})`,
    );
  }
  return ethers.getAddress(ethers.hexlify(ethers.toBeHex(address, 20)));
}

function normalize_types(value: string[] | undefined): string[] {
  if (value === undefined) return [...EVENT_TYPES];
  if (value.length === 0) {
    throw new McpError("invalid_argument", "types must not be empty");
  }
  const out: string[] = [];
  for (const type of value) {
    if (!is_event_type(type)) {
      throw new McpError(
        "invalid_argument",
        `unknown event type: ${type} (call list_event_types for valid names)`,
      );
    }
    if (!out.includes(type)) out.push(type);
  }
  return out;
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
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new McpError("invalid_argument", "limit must be between 1 and 100");
  }
  const order = args.order ?? "desc";
  if (order !== "asc" && order !== "desc") {
    throw new McpError("invalid_argument", "order must be asc or desc");
  }
  if (args.run !== undefined && !["v11a", "v11b", "v11c"].includes(args.run)) {
    throw new McpError("invalid_argument", "run must be v11a, v11b or v11c");
  }
  let pool: string | undefined;
  if (args.pool !== undefined) {
    if (!/^[Pp]\d{3}$/.test(args.pool)) {
      throw new McpError(
        "invalid_argument",
        "pool must be a name such as P000",
      );
    }
    pool = args.pool.toUpperCase();
  }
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
  const from_block = block_bound(args.from_block, "from_block");
  const to_block = block_bound(args.to_block, "to_block");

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

function make_groups(
  ctx: McpContext,
  contracts: ResolvedEventContract[],
  query: NormalizedEventQuery,
): {
  groups: EventScanGroup[];
  by_address: Map<string, ResolvedEventContract>;
} {
  const batches = new Map<string, {
    family: ResolvedEventContract["family"];
    run: ResolvedEventContract["run"];
    contracts: ResolvedEventContract[];
  }>();
  const by_address = new Map<string, ResolvedEventContract>();
  for (const contract of contracts) {
    const topics = topics_for(query.types, contract.family, contract.run);
    if (topics.length === 0) continue;
    by_address.set(contract.address.toLowerCase(), contract);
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
      accept: (event) => {
        const definition: EventDefinition | undefined = event_definition(
          event.type,
        );
        if (definition === undefined) return false;
        if (query.user !== undefined) {
          const matched = Object.values(event.participants).some((
            participant,
          ) => participant.toLowerCase() === query.user!.toLowerCase());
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
      },
    });
  }
  return { groups, by_address };
}

function timeout_after<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new McpError("timeout", message)),
        Math.max(1, ms),
      );
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function summary_text(
  returned: number,
  complete: boolean,
  range_defaulted: boolean,
  failures: number,
): string {
  const scope = range_defaulted ? " within the default last 7 days" : "";
  let text = returned === 0
    ? complete
      ? `No matching events${scope}.`
      : `No matching events in the scanned portion${scope}; continue with next_cursor.`
    : `Returned ${returned} event${returned === 1 ? "" : "s"}${scope}.`;
  if (!complete && returned > 0) {
    text += " More history remains; use next_cursor.";
  }
  if (complete && range_defaulted) {
    text += " Older history requires an explicit from or from_block.";
  }
  if (failures > 0) {
    text += ` ${failures} matched log${
      failures === 1 ? "" : "s"
    } could not be decoded.`;
  }
  return text;
}

/**
 * `get_events` — decoded historical protocol activity.
 */
export async function get_events(
  ctx: McpContext,
  args: GetEventsArgs,
): Promise<ToolOutput> {
  return await ctx.call(async () => {
    ctx.holders_index.pause();
    ctx.roles_index.pause();
    try {
      const started = ctx.events.now();
      let query: NormalizedEventQuery;
      let anchor: EventCursorPayload["anchor"];
      let position: EventCursorPayload["position"];

      if (args.cursor !== undefined) {
        if (query_has_other_args(args)) {
          throw new McpError(
            "invalid_argument",
            "cursor is exclusive; do not combine it with query arguments",
          );
        }
        const decoded = decode_cursor(args.cursor, ctx.chain_id);
        await timeout_after(
          ctx.events.verify_anchor(
            decoded.anchor.block,
            decoded.anchor.hash,
          ),
          DISCOVERY_BUDGET_MS,
          "anchor verification exceeded the event budget",
        );
        query = decoded.query;
        anchor = decoded.anchor;
        position = decoded.position;
      } else {
        const created = await timeout_after(
          new_query(ctx, args),
          RANGE_RESOLUTION_BUDGET_MS,
          "time range resolution exceeded the event budget; pass from_block/to_block or narrow the time range",
        );
        query = created.query;
        anchor = created.anchor;
        position = query.order === "desc"
          ? { block: query.to_block }
          : { block: query.from_block };
      }

      const contracts = await timeout_after(
        ctx.events.contracts_for(query.types, {
          pool: query.pool,
          run: query.run,
        }),
        DISCOVERY_BUDGET_MS,
        "contract lookup exceeded the event budget; narrow pool, run, or types",
      );
      if (contracts.length === 0) {
        throw new McpError(
          "not_found",
          `no historical contracts match${
            query.pool === undefined ? "" : ` pool ${query.pool}`
          }${query.run === undefined ? "" : ` run ${query.run}`}`,
        );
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
        throw new McpError(
          "not_found",
          "no historical contracts implement the selected event types",
        );
      }

      const remaining_scan = TOOL_TIMEOUT_MS - ENRICH_RESERVE_MS -
        (ctx.events.now() - started);
      if (remaining_scan <= 0) {
        throw new McpError(
          "timeout",
          "event budget exhausted before scanning; narrow pool, run, or types",
        );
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
        "event enrichment exceeded the tool budget",
      );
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
      const query_echo: Record<string, unknown> = {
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
        text: summary_text(
          events.length,
          complete,
          query.range_defaulted,
          scan.decode_failures,
        ),
        structured: {
          chain_id: ctx.chain_id,
          query: query_echo,
          range: {
            from_block: query.from_block,
            to_block: query.to_block,
            from_block_time: new Date(from_block.timestamp * 1000)
              .toISOString(),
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
        },
      };
    } finally {
      ctx.roles_index.resume();
      ctx.holders_index.resume();
    }
  }, TOOL_TIMEOUT_MS);
}
