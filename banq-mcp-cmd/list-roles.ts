import type { Registry } from "../env/registry.ts";
import { hex, sanitize } from "./tool/amounts.ts";
import { define_tool } from "./tool/define.ts";
import { resolve_pool } from "./tool/pool.ts";
import { tool_error } from "./prompts/errors.ts";
import {
  render_list_roles,
  render_list_roles_not_ready,
  render_list_roles_outside,
} from "./prompts/summary.ts";
import type { McpContext } from "./types.ts";
import {
  reconstruct,
  role_name,
  sorted_roles,
  target_names,
} from "../banq-idx/acma/acma-state.ts";
import type {
  AcmaEvent,
  AcmaState,
  RoleState,
  TargetState,
} from "../banq-idx/acma/acma-types.ts";
import type { RoleIndexSnapshot } from "../banq-idx/acma/roles-index.ts";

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

type RolesScan = {
  from_block: number | null;
  to_block: number | null;
  indexed_to: number | null;
  head_block: number | null;
  deploy_block: number | null;
  lag_blocks: number | null;
  range_covered: boolean;
  range_reason: string | null;
  deploy_block_reason?: string | null;
  requested_from_block?: number;
  requested_to_block?: number;
  coverage_from_block?: number;
  coverage_to_block?: number;
};

type RolesData = {
  chain_id: number;
  run: string;
  acma: string;
  scope: string;
  status: string;
  partial: boolean;
  stale: boolean;
  reason: string | null;
  truncated: boolean;
  limits: typeof LIMITS;
  scan: RolesScan;
  events: number | null;
  roles: unknown[] | null;
  targets: unknown[] | null;
  last_error: unknown;
};

type RolesRange = {
  coverage_from: number;
  coverage_to: number;
  want_from: number;
  want_to: number;
  covered_from: number;
  covered_to: number;
  range_covered: boolean;
  deploy: number | null;
  lag: number | null;
};

type RolesStateSummary = {
  deploy_unknown: boolean;
  backfill_incomplete: boolean;
  partial: boolean;
  status: "error" | "partial" | "ready";
  range_reason: string | null;
  reason: string | null;
};

function lag_blocks(
  head: number | null,
  indexed_to: number | null,
): number | null {
  if (head === null || indexed_to === null) return null;
  return Math.max(0, head - indexed_to);
}

function roles_base(
  ctx: McpContext,
  acma: string,
  scope: string,
) {
  return {
    chain_id: ctx.chain_id,
    run: ctx.run,
    acma,
    scope,
  };
}

function scan_base(
  from_block: number | null,
  to_block: number | null,
  snapshot: RoleIndexSnapshot,
  lag: number | null,
  deploy: number | null,
) {
  return {
    from_block,
    to_block,
    indexed_to: snapshot.indexed_to,
    head_block: snapshot.head_block,
    deploy_block: deploy,
    lag_blocks: lag,
  };
}

function pending_roles_result(
  ctx: McpContext,
  snapshot: RoleIndexSnapshot,
  acma: string,
  scope: string,
  lag: number | null,
  deploy: number | null,
): RolesData {
  const status = snapshot.status === "error" ? "error" : "indexing";
  const reason = status === "error" ? "index_failed" : "indexing";
  return {
    ...roles_base(ctx, acma, scope),
    status,
    partial: true,
    stale: snapshot.stale,
    reason,
    truncated: false,
    limits: LIMITS,
    scan: {
      ...scan_base(
        snapshot.from_block,
        snapshot.indexed_to,
        snapshot,
        lag,
        deploy,
      ),
      range_covered: false,
      range_reason: reason,
    },
    events: null,
    roles: null,
    targets: null,
    last_error: snapshot.last_error,
  };
}

function outside_range_result(
  ctx: McpContext,
  snapshot: RoleIndexSnapshot,
  acma: string,
  scope: string,
  range: RolesRange,
): RolesData {
  return {
    ...roles_base(ctx, acma, scope),
    status: "partial",
    partial: true,
    stale: snapshot.stale,
    reason: "requested_range_not_indexed",
    truncated: false,
    limits: LIMITS,
    scan: {
      ...scan_base(
        range.covered_from,
        range.covered_to,
        snapshot,
        range.lag,
        range.deploy,
      ),
      range_covered: false,
      range_reason: "requested_range_not_indexed",
      requested_from_block: range.want_from,
      requested_to_block: range.want_to,
      coverage_from_block: range.coverage_from,
      coverage_to_block: range.coverage_to,
    },
    events: null,
    roles: null,
    targets: null,
    last_error: snapshot.last_error,
  };
}

function resolve_roles_state(
  snapshot: RoleIndexSnapshot,
  range_covered: boolean,
  covered_from: number,
  deploy: number | null,
): RolesStateSummary {
  const deploy_unknown = deploy === null;
  const backfill_incomplete = deploy !== null && covered_from > deploy;
  const partial = snapshot.partial || snapshot.stale || !range_covered ||
    deploy_unknown || backfill_incomplete;
  const status = snapshot.stale ? "error" : partial ? "partial" : "ready";
  const range_reason = range_covered
    ? null
    : "requested_range_partially_indexed";
  let reason: string | null = null;
  if (partial) {
    if (!range_covered) {
      reason = "requested_range_partially_indexed";
    } else if (snapshot.stale) {
      reason = snapshot.last_error?.reason ?? "stale";
    } else if (deploy_unknown) {
      reason = "deploy_block_unknown";
    } else if (backfill_incomplete) {
      reason = "backfill_incomplete";
    } else {
      reason = "partial_coverage";
    }
  }
  return {
    deploy_unknown,
    backfill_incomplete,
    partial,
    status,
    range_reason,
    reason,
  };
}

function build_role_rows(roles: RoleState[], reg: Registry) {
  return roles.slice(0, MAX_ROLES).map((role) => ({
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
}

function build_target_rows(
  targets: TargetState[],
  state: AcmaState,
  names: Map<bigint, string>,
  reg: Registry,
) {
  return targets.slice(0, MAX_TARGETS).map((target) => ({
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
}

function ready_roles_result(
  ctx: McpContext,
  snapshot: RoleIndexSnapshot,
  state: AcmaState,
  reg: Registry,
  acma: string,
  scope: string,
  pool_address: bigint | undefined,
  range: RolesRange,
): RolesData {
  const summary = resolve_roles_state(
    snapshot,
    range.range_covered,
    range.covered_from,
    range.deploy,
  );
  const names = target_names(state);
  const targets = [...state.targets.values()]
    .filter((target) =>
      pool_address === undefined || target.address === pool_address
    )
    .sort((
      a,
      b,
    ) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  const referenced = new Set<bigint>();
  for (const target of targets) {
    for (const roleId of target.functions.values()) referenced.add(roleId);
  }
  const roles = sorted_roles(state).filter((role) =>
    pool_address === undefined || referenced.has(role.id)
  );
  const role_rows = build_role_rows(roles, reg);
  const target_rows = build_target_rows(targets, state, names, reg);
  const truncated = roles.length > role_rows.length ||
    targets.length > target_rows.length ||
    roles.some((role) => role.members.size > MAX_MEMBERS) ||
    targets.some((target) => target.functions.size > MAX_FUNCTIONS);

  return {
    ...roles_base(ctx, acma, scope),
    status: summary.status,
    partial: summary.partial,
    stale: snapshot.stale,
    reason: summary.reason,
    truncated,
    limits: LIMITS,
    scan: {
      ...scan_base(
        range.covered_from,
        range.covered_to,
        snapshot,
        range.lag,
        range.deploy,
      ),
      deploy_block_reason: summary.deploy_unknown
        ? "deploy_block_unknown"
        : null,
      range_covered: range.range_covered,
      range_reason: summary.range_reason,
      requested_from_block: range.want_from,
      requested_to_block: range.want_to,
      coverage_from_block: range.coverage_from,
      coverage_to_block: range.coverage_to,
    },
    events: state.events.length,
    roles: role_rows,
    targets: target_rows,
    last_error: snapshot.last_error,
  };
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
): Promise<RolesData> {
  const reg = await ctx.registry();
  if (reg.acma === 0n) {
    throw tool_error("not_found", "acma_not_discovered", {});
  }
  const acma = hex(reg.acma);
  const pool = args.pool ? await resolve_pool(ctx, args.pool) : undefined;
  const scope = pool === undefined ? "all pools" : pool.name;
  const snap = ctx.roles_index.snapshot();
  const lag = lag_blocks(snap.head_block, snap.indexed_to);
  const deploy = snap.deploy_block;

  if (snap.state === null) {
    return pending_roles_result(ctx, snap, acma, scope, lag, deploy);
  }

  const coverage_from = snap.from_block ?? 0;
  const coverage_to = snap.indexed_to ?? coverage_from;
  const want_to = args.to_block ?? coverage_to;
  const want_from = args.from_block ??
    (args.window !== undefined
      ? Math.max(0, want_to - args.window)
      : coverage_from);
  if (want_from > want_to) {
    throw tool_error("invalid_argument", "roles_range_inverted", {
      from_block: want_from,
      to_block: want_to,
    });
  }

  const covered_from = Math.max(want_from, coverage_from);
  const covered_to = Math.min(want_to, coverage_to);
  const range_covered = want_from >= coverage_from && want_to <= coverage_to;
  const has_overlap = covered_from <= covered_to;
  const range: RolesRange = {
    coverage_from,
    coverage_to,
    want_from,
    want_to,
    covered_from,
    covered_to,
    range_covered,
    deploy,
    lag,
  };

  if (!has_overlap) {
    return outside_range_result(ctx, snap, acma, scope, range);
  }

  const state: AcmaState =
    covered_from === coverage_from && covered_to === coverage_to
      ? snap.state
      : reconstruct(
        snap.state.events.filter((e: AcmaEvent) =>
          e.block >= covered_from && e.block <= covered_to
        ),
      );
  return ready_roles_result(
    ctx,
    snap,
    state,
    reg,
    acma,
    scope,
    pool?.address,
    range,
  );
}

function render_roles_result(data: RolesData): string {
  if (data.roles === null) {
    const {
      requested_from_block,
      requested_to_block,
      coverage_from_block,
      coverage_to_block,
    } = data.scan;
    if (
      requested_from_block !== undefined &&
      requested_to_block !== undefined &&
      coverage_from_block !== undefined &&
      coverage_to_block !== undefined
    ) {
      return render_list_roles_outside({
        acma: data.acma,
        want_from: requested_from_block,
        want_to: requested_to_block,
        coverage_from: coverage_from_block,
        coverage_to: coverage_to_block,
        scope: data.scope,
      });
    }
    return render_list_roles_not_ready({
      acma: data.acma,
      status: data.status,
      scope: data.scope,
    });
  }
  return render_list_roles({
    acma: data.acma,
    role_count: data.roles.length,
    target_count: data.targets?.length ?? 0,
    scope: data.scope,
    covered_from: data.scan.from_block ?? 0,
    covered_to: data.scan.to_block ?? 0,
    partial: data.partial,
    reason: data.reason,
    deploy: data.scan.deploy_block,
    coverage_from: data.scan.coverage_from_block ?? 0,
    coverage_to: data.scan.coverage_to_block ?? 0,
  });
}

export const list_roles_tool = define_tool({
  run: list_roles,
  render: render_roles_result,
});
