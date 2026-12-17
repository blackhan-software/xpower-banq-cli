import { McpError } from "../banq-mcp/mcp-errors.ts";
import { hex, sanitize } from "./tool/amounts.ts";
import { resolve_pool } from "./tool/pool.ts";
import type { McpContext, ToolOutput } from "./types.ts";
import {
  reconstruct,
  role_name,
  sorted_roles,
  target_names,
} from "../contract/acma/acma-state.ts";
import type { AcmaEvent, AcmaState } from "../contract/acma/acma-types.ts";

/** Bound the response; governance is small, but logs are not. */
const MAX_ROLES = 256;
const MAX_MEMBERS = 256;
const MAX_TARGETS = 256;
const MAX_FUNCTIONS = 256;
const LIMITS = {
  roles: MAX_ROLES,
  members: MAX_MEMBERS,
  targets: MAX_TARGETS,
  functions: MAX_FUNCTIONS,
} as const;

function lag_blocks(
  head: number | null,
  indexed_to: number | null,
): number | null {
  if (head === null || indexed_to === null) return null;
  return Math.max(0, head - indexed_to);
}

/**
 * `list_roles` — ACMA roles, members, targets and delays.
 *
 * Reads only the background index snapshot; it never fetches logs or resolves
 * the ACMA deploy block in the request path. `from_block`/`to_block`/`window`
 * are view filters over already-indexed coverage.
 */
export async function list_roles(
  ctx: McpContext,
  args: {
    pool?: string;
    from_block?: number;
    to_block?: number;
    window?: number;
  },
): Promise<ToolOutput> {
  const reg = await ctx.registry();
  if (reg.acma === 0n) {
    throw new McpError("not_found", "ACMA address was not discovered");
  }
  const acma = hex(reg.acma);
  const pool = args.pool ? await resolve_pool(ctx, args.pool) : undefined;
  const scope = pool === undefined ? "all pools" : pool.name;
  const snap = ctx.roles_index.snapshot();
  const lag = lag_blocks(snap.head_block, snap.indexed_to);
  const deploy = snap.deploy_block;

  if (snap.state === null) {
    const status = snap.status === "error" ? "error" : "indexing";
    const reason = status === "error" ? "index_failed" : "indexing";
    const text =
      `ACMA ${acma}: role index is not ready (${status}) for ${scope}; retry shortly`;
    return {
      text,
      structured: {
        chain_id: ctx.chain_id,
        run: ctx.run,
        acma,
        scope,
        status,
        partial: true,
        stale: snap.stale,
        reason,
        truncated: false,
        limits: LIMITS,
        scan: {
          from_block: snap.from_block,
          to_block: snap.indexed_to,
          indexed_to: snap.indexed_to,
          head_block: snap.head_block,
          deploy_block: deploy,
          lag_blocks: lag,
          range_covered: false,
          range_reason: reason,
        },
        events: null,
        roles: null,
        targets: null,
        last_error: snap.last_error,
      },
    };
  }

  const coverage_from = snap.from_block ?? 0;
  const coverage_to = snap.indexed_to ?? coverage_from;
  const want_to = args.to_block ?? coverage_to;
  const want_from = args.from_block ??
    (args.window !== undefined
      ? Math.max(0, want_to - args.window)
      : coverage_from);
  if (want_from > want_to) {
    throw new McpError(
      "invalid_argument",
      `from_block ${want_from} is after to_block ${want_to}`,
    );
  }

  const covered_from = Math.max(want_from, coverage_from);
  const covered_to = Math.min(want_to, coverage_to);
  const range_covered = want_from >= coverage_from && want_to <= coverage_to;
  const has_overlap = covered_from <= covered_to;

  if (!has_overlap) {
    const text =
      `ACMA ${acma}: requested range ${want_from}..${want_to} is outside indexed coverage ${coverage_from}..${coverage_to} for ${scope}`;
    return {
      text,
      structured: {
        chain_id: ctx.chain_id,
        run: ctx.run,
        acma,
        scope,
        status: "partial",
        partial: true,
        stale: snap.stale,
        reason: "requested_range_not_indexed",
        truncated: false,
        limits: LIMITS,
        scan: {
          from_block: covered_from,
          to_block: covered_to,
          indexed_to: snap.indexed_to,
          head_block: snap.head_block,
          deploy_block: deploy,
          lag_blocks: lag,
          range_covered: false,
          range_reason: "requested_range_not_indexed",
        },
        events: null,
        roles: null,
        targets: null,
        last_error: snap.last_error,
      },
    };
  }

  const state: AcmaState =
    covered_from === coverage_from && covered_to === coverage_to
      ? snap.state
      : reconstruct(
        snap.state.events.filter((e: AcmaEvent) =>
          e.block >= covered_from && e.block <= covered_to
        ),
      );
  const deploy_unknown = deploy === null;
  const backfill_incomplete = deploy !== null && covered_from > deploy;
  const partial = snap.partial || snap.stale || !range_covered ||
    deploy_unknown || backfill_incomplete;
  const status = snap.stale ? "error" : partial ? "partial" : "ready";
  const range_reason = range_covered
    ? null
    : "requested_range_partially_indexed";
  const reason = !partial
    ? null
    : !range_covered
    ? "requested_range_partially_indexed"
    : snap.stale
    ? (snap.last_error?.reason ?? "stale")
    : deploy_unknown
    ? "deploy_block_unknown"
    : backfill_incomplete
    ? "backfill_incomplete"
    : "partial_coverage";
  const names = target_names(state);

  const targets = [...state.targets.values()]
    .filter((t) => pool === undefined || t.address === pool.address)
    .sort((
      a,
      b,
    ) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  const referenced = new Set<bigint>();
  for (const target of targets) {
    for (const roleId of target.functions.values()) referenced.add(roleId);
  }
  const roles = sorted_roles(state).filter((role) =>
    pool === undefined || referenced.has(role.id)
  );

  const role_rows = roles.slice(0, MAX_ROLES).map((role) => ({
    id: role.id.toString(),
    name: sanitize(role_name(role)),
    tier: role.tier,
    admin_role: role.adminRole.toString(),
    guard_role: role.guardRole.toString(),
    grant_delay_s: role.grantDelay,
    members: [...role.members.entries()].slice(0, MAX_MEMBERS).map(
      ([account, member]) => ({
        address: hex(account),
        label: sanitize(reg.byAddress.get(account) ?? hex(account)),
        exec_delay_s: member.execDelay,
      }),
    ),
  }));

  const target_rows = targets.slice(0, MAX_TARGETS).map((target) => ({
    address: hex(target.address),
    label: sanitize(
      names.get(target.address) ?? reg.byAddress.get(target.address) ??
        hex(target.address),
    ),
    closed: target.closed,
    admin_delay_s: target.adminDelay,
    functions: [...target.functions.entries()].slice(0, MAX_FUNCTIONS).map(
      ([selector, roleId]) => {
        const role = state.roles.get(roleId);
        return {
          selector,
          role_id: roleId.toString(),
          role: role ? sanitize(role_name(role)) : null,
        };
      },
    ),
  }));

  const truncated = roles.length > role_rows.length ||
    targets.length > target_rows.length ||
    roles.some((r) => r.members.size > MAX_MEMBERS) ||
    targets.some((t) => t.functions.size > MAX_FUNCTIONS);

  const text =
    `ACMA ${acma}: ${role_rows.length} role(s), ${target_rows.length} target(s) for ${scope} over blocks ${covered_from}..${covered_to}${
      partial
        ? ` (partial; reason=${reason}; deploy=${
          deploy ?? "unknown"
        }; indexed=${coverage_from}..${coverage_to})`
        : ""
    }`;
  return {
    text,
    structured: {
      chain_id: ctx.chain_id,
      run: ctx.run,
      acma,
      scope,
      status,
      partial,
      stale: snap.stale,
      reason,
      truncated,
      limits: LIMITS,
      scan: {
        from_block: covered_from,
        to_block: covered_to,
        indexed_to: snap.indexed_to,
        head_block: snap.head_block,
        deploy_block: deploy,
        deploy_block_reason: deploy_unknown ? "deploy_block_unknown" : null,
        lag_blocks: lag,
        range_covered,
        range_reason,
      },
      events: state.events.length,
      roles: role_rows,
      targets: target_rows,
      last_error: snap.last_error,
    },
  };
}
