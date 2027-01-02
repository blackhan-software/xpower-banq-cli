import type { McpServerType } from "../banq-mcp/mcp-sdk.ts";
import { z } from "zod";

import type { McpContext } from "../banq-mcp/mcp-context.ts";
import {
  ADDRESS,
  AMOUNT,
  BLOCK_BOUND,
  EVENT_TYPE,
  ORACLE,
  ORDER,
  POOL,
  RUN,
  TIMESTAMP,
  TOKEN,
} from "./tool/schema.ts";
import { get_events_tool, type GetEventsArgs } from "./get-events.ts";
import { get_pow_difficulty_tool } from "./get-pow-difficulty.ts";
import { get_caps_tool } from "./get-caps.ts";
import { get_rates_tool } from "./get-rates.ts";
import { get_oracle_tool } from "./get-oracle.ts";
import { get_pool_tool } from "./get-pool.ts";
import { list_pools_tool } from "./list-pools.ts";
import { get_health_tool } from "./get-health.ts";
import { get_position_tool } from "./get-position.ts";
import { get_holders_tool } from "./get-holders.ts";
import { get_pool_config_tool } from "./get-pool-config.ts";
import { list_roles_tool } from "./list-roles.ts";
import { get_vault_tool } from "./get-vault.ts";
import { list_event_types_tool } from "./list-event-types.ts";
import { get_skill_tool } from "./get-skill.ts";
import { run_tool } from "./tool/define.ts";

/** Every tool is read-only; annotations are hints, not controls. */
const READ_ONLY = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const ORACLE_INPUT = z.object({
  pool: POOL.optional(),
  oracle: ORACLE.optional(),
  source: TOKEN.optional(),
  target: TOKEN.optional(),
}).refine(
  (args) => args.pool !== undefined || args.oracle !== undefined,
  { message: "pass either `pool` or `oracle`" },
).refine(
  (args) => (args.source === undefined) === (args.target === undefined),
  { message: "pass both `source` and `target`, or neither" },
).meta({
  anyOf: [{ required: ["pool"] }, { required: ["oracle"] }],
  dependencies: { source: ["target"], target: ["source"] },
});

/**
 * Catalogue used by `--list-tools` (stderr) and the registration below.
 */
export const TOOL_NAMES = [
  "list_pools",
  "get_pool",
  "get_position",
  "get_health",
  "get_holders",
  "get_rates",
  "get_caps",
  "get_oracle",
  "get_pow_difficulty",
  "list_roles",
  "get_vault",
  "get_pool_config",
  "get_events",
  "list_event_types",
  "get_skill",
] as const;

/**
 * Register the read-only tools on the server.
 */
export function register_tools(server: McpServerType, ctx: McpContext): void {
  server.registerTool("list_pools", {
    description:
      "List configured pools with their tokens, oracle and per-token caps.",
    annotations: READ_ONLY,
  }, () => run_tool(ctx, list_pools_tool, {}));

  server.registerTool("get_pool", {
    description:
      "Market snapshot for one pool: caps, usage, utilization and model rates.",
    inputSchema: { pool: POOL },
    annotations: READ_ONLY,
  }, (args: { pool: string }) => run_tool(ctx, get_pool_tool, args));

  server.registerTool(
    "get_position",
    {
      description:
        "Supply and borrow balances (principal and interest-accrued totals) for a user, per token, with lock state and wrapped shares.",
      inputSchema: { user: ADDRESS, pool: POOL.optional() },
      annotations: READ_ONLY,
    },
    (args: { user: string; pool?: string }) =>
      run_tool(ctx, get_position_tool, args),
  );

  server.registerTool(
    "get_health",
    {
      description:
        "Weighted net asset value and health ratio for a user, per pool.",
      inputSchema: { user: ADDRESS, pool: POOL.optional() },
      annotations: READ_ONLY,
    },
    (args: { user: string; pool?: string }) =>
      run_tool(ctx, get_health_tool, args),
  );

  server.registerTool(
    "get_holders",
    {
      description:
        "Top suppliers or borrowers for a pool token, sourced from Routescan " +
        "and cached for up to 3 minutes. An in-memory RPC Transfer-log index is " +
        "warmed in the background; it is used automatically when Routescan fails " +
        "or directly when source='rpc' (source='auto' default, 'routescan' " +
        "disables fallback). Returns status indexing/partial with phase and scan " +
        "progress until warmed; warm-up is bounded and retryable. `partial` " +
        "means the underlying holder data is incomplete (indexing, stale, " +
        "skipped/undecodable entries, or wrapped conversion failure), not page " +
        "truncation; use has_more with page/limit for pagination. " +
        "wrapped=true returns holders of the ERC-4626 wrapped " +
        "supply position shares instead of the raw position holders.",
      inputSchema: {
        pool: POOL,
        token: TOKEN,
        mode: z.enum(["supply", "borrow"]),
        wrapped: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        page: z.number().int().min(1).optional(),
        source: z.enum(["auto", "routescan", "rpc"]).optional(),
      },
      annotations: READ_ONLY,
    },
    (
      args: {
        pool: string;
        token: string;
        mode: "supply" | "borrow";
        wrapped?: boolean;
        limit?: number;
        page?: number;
        source?: "auto" | "routescan" | "rpc";
      },
    ) => run_tool(ctx, get_holders_tool, args),
  );

  server.registerTool(
    "get_rates",
    {
      description:
        "Current supply and borrow rates plus utilization, per pool and token.",
      inputSchema: { pool: POOL.optional(), token: TOKEN.optional() },
      annotations: READ_ONLY,
    },
    (args: { pool?: string; token?: string }) =>
      run_tool(ctx, get_rates_tool, args),
  );

  server.registerTool(
    "get_caps",
    {
      description:
        "Supply/borrow caps, usage and remaining headroom, optionally with a user's remaining mint room.",
      inputSchema: {
        pool: POOL.optional(),
        token: TOKEN.optional(),
        user: ADDRESS.optional(),
      },
      annotations: READ_ONLY,
    },
    (args: { pool?: string; token?: string; user?: string }) =>
      run_tool(ctx, get_caps_tool, args),
  );

  server.registerTool("get_oracle", {
    description:
      "Quotes, bid/ask, freshness, feed quote/timestamp and retwap sample status for a pool's oracle pair. " +
      "Pass `pool` or `oracle`; `source` and `target` must be supplied together. " +
      "`fresh` and `stale` are independent oracle contract predicates per direction (top-level fresh requires every direction fresh; top-level stale is true if any direction is stale; partial results use null), so fresh=false with stale=false is a valid contract state. " +
      "`feed_fresh`/`feed_stale` compare feed age_seconds with oracle.limit_s and do not alter contract flags; retwap sample age is diagnostic only.",
    inputSchema: ORACLE_INPUT,
    annotations: READ_ONLY,
  }, (
    args: { pool?: string; oracle?: string; source?: string; target?: string },
  ) => run_tool(ctx, get_oracle_tool, args));

  server.registerTool("get_pow_difficulty", {
    description:
      "Proof-of-work threshold and cached block hash for supply, borrow or liquidate. " +
      "Difficulty is amount-sensitive: fractional amounts below 1 require PoW that " +
      "increases as the amount shrinks, amounts >= 1 require 0, and 0 is invalid. " +
      "amount is required for supply/borrow and ignored for liquidate (use partial_exp).",
    inputSchema: {
      pool: POOL,
      mode: z.enum(["supply", "borrow", "liquidate"]),
      token: TOKEN.optional(),
      amount: AMOUNT.optional(),
      partial_exp: z.number().int().min(0).max(255).optional(),
    },
    annotations: READ_ONLY,
  }, (
    args: {
      pool: string;
      mode: "supply" | "borrow" | "liquidate";
      token?: string;
      amount?: string;
      partial_exp?: number;
    },
  ) => run_tool(ctx, get_pow_difficulty_tool, args));

  server.registerTool("list_roles", {
    description:
      `ACMA roles, members, targets and delays (optionally scoped to one pool). ` +
      `Served from a background-maintained index; while it warms up the result ` +
      `is explicitly flagged indexing/partial. Optional from_block/to_block/window ` +
      `filter already-indexed coverage and never trigger a synchronous replay. ` +
      `Partial reasons distinguish requested_range_not_indexed, deploy_block_unknown ` +
      `(with last_error retry state), backfill_incomplete and partial_coverage. ` +
      `Response rows are capped at 256 roles, 256 members per role, 256 targets ` +
      `and 256 functions per target; truncated=true when any cap applies.`,
    inputSchema: {
      pool: POOL.optional(),
      from_block: z.number().int().min(0).optional(),
      to_block: z.number().int().min(0).optional(),
      window: z.number().int().positive().max(2_000_000).optional(),
    },
    annotations: READ_ONLY,
  }, (
    args: {
      pool?: string;
      from_block?: number;
      to_block?: number;
      window?: number;
    },
  ) => run_tool(ctx, list_roles_tool, args));

  server.registerTool(
    "get_vault",
    {
      description:
        "Vault accounting, fees, POL and wrapper (ERC-4626) state, per pool and token.",
      inputSchema: { pool: POOL.optional(), token: TOKEN.optional() },
      annotations: READ_ONLY,
    },
    (args: { pool?: string; token?: string }) =>
      run_tool(ctx, get_vault_tool, args),
  );

  server.registerTool("get_pool_config", {
    description:
      "Pool configuration snapshot: contract addresses, weights/LTV, lock bonus/malus and rate models.",
    inputSchema: { pool: POOL },
    annotations: READ_ONLY,
  }, (args: { pool: string }) => run_tool(ctx, get_pool_config_tool, args));

  server.registerTool(
    "get_events",
    {
      description:
        "Historical decoded protocol events, newest first by default. Without a " +
        "lower bound, queries the seven days before the anchored upper block; " +
        "each page is additionally bounded by max_blocks/deadline_ms, so use " +
        "next_cursor to continue an incomplete page. Filter by event type, " +
        "pool, token (market/underlying symbol or address; wrapper contracts match their resolved asset token), user and run (defaults to the configured run); page " +
        "with the opaque cursor. An empty page with a next_cursor is incomplete, " +
        "not proof of absence. Events include emitted amounts only (vault and " +
        "wrapper share amounts are reported in amounts); no derived balances.",
      inputSchema: {
        types: z.array(EVENT_TYPE).optional(),
        pool: POOL.optional(),
        token: TOKEN.optional(),
        user: ADDRESS.optional(),
        run: RUN.optional(),
        from: TIMESTAMP.optional(),
        to: TIMESTAMP.optional(),
        from_block: BLOCK_BOUND.optional(),
        to_block: BLOCK_BOUND.optional(),
        order: ORDER.optional(),
        limit: z.number().int().min(1).max(100).optional(),
        cursor: z.string().optional(),
      },
      annotations: READ_ONLY,
    },
    (args: {
      types?: string[];
      pool?: string;
      token?: string;
      user?: string;
      run?: string;
      from?: string;
      to?: string;
      from_block?: number;
      to_block?: number;
      order?: string;
      limit?: number;
      cursor?: string;
    }) => run_tool(ctx, get_events_tool, args as GetEventsArgs),
  );

  server.registerTool("list_event_types", {
    description:
      "List historical event types with their fields, amount semantics, versions and filters.",
    inputSchema: {},
    annotations: READ_ONLY,
  }, () => run_tool(ctx, list_event_types_tool, {}));

  server.registerTool("get_skill", {
    description:
      "Return a bundled harness skill (Markdown) and installation paths. Defaults to the `banq` skill.",
    inputSchema: { name: z.string().optional() },
    annotations: READ_ONLY,
  }, (args: { name?: string }) => run_tool(ctx, get_skill_tool, args));
}
