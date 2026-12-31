/**
 * Model-facing success summaries. Every function is pure and receives only the
 * data the sentence needs; tools keep all retrieval and branching logic.
 */

function counted(
  count: number,
  singular: string,
  plural: string,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function join_fragments(
  parts: Array<string | false | null | undefined>,
  separator = ", ",
): string {
  return parts
    .filter((part): part is string =>
      typeof part === "string" && part.length > 0
    )
    .join(separator);
}

export function render_list_pools(
  data: { block_number: number; pools: Array<{ pool: string }> },
): string {
  const { block_number, pools } = data;
  const names = pools.map((pool) => pool.pool).join(", ");
  return `${pools.length} pool(s) at block ${block_number}: ${names}`;
}

export function render_get_pool(
  data: {
    pool: { name: string };
    tokens: unknown[];
    oracle: { name: string };
    block_number: number;
  },
): string {
  const { pool, tokens, oracle, block_number } = data;
  return `Pool ${pool.name}: ${tokens.length} token(s), oracle ${oracle.name}, block ${block_number}`;
}

export function render_get_position(
  data: {
    user: string;
    pools: Array<{ tokens: unknown[] }>;
    block_number: number;
  },
): string {
  const { user, pools, block_number } = data;
  const count = pools.reduce((total, pool) => total + pool.tokens.length, 0);
  return `${count} position(s) for ${user} across ${pools.length} pool(s) at block ${block_number}`;
}

type HealthSummaryData = {
  user: string;
  pools: Array<{ pool: string; health: { healthy: boolean } }>;
  block_number: number;
};

export function render_get_health(data: HealthSummaryData): string {
  const { user, pools, block_number } = data;
  const unhealthy = pools
    .filter((pool) => !pool.health.healthy)
    .map((pool) => pool.pool);
  if (unhealthy.length === 0) {
    return `${user} is healthy in all ${pools.length} pool(s) at block ${block_number}`;
  }
  const unhealthy_list = unhealthy.join(", ");
  return `${user} is unhealthy in ${unhealthy_list} at block ${block_number}`;
}

type HoldersSummaryData = {
  pool: string;
  token: string;
  mode: "supply" | "borrow";
  wrapped: boolean;
  source: string;
  fallback?: boolean;
  status: string;
  stale?: boolean;
  cached: boolean;
  has_more: boolean;
  phase?: string | null;
  last_error?: { reason?: string } | null;
  holders: unknown[] | null;
  wrapper: { symbol: string } | null;
  explorer_error?: { reason: string } | null;
};

function holders_index_state(data: HoldersSummaryData): string {
  const state = data.status === "error" ? "unavailable" : "warming up";
  if (data.phase == null) return state;
  return `${state} (${data.phase})`;
}

function holders_retry_hint(data: HoldersSummaryData): string {
  if (data.status !== "error") return "retry shortly";
  if (data.last_error?.reason === "timeout") {
    return "retry the request to resume from its saved cursor";
  }
  return "retry shortly";
}

function render_holders_pending(data: HoldersSummaryData): string {
  const state = holders_index_state(data);
  const retry_hint = holders_retry_hint(data);
  const summary =
    `RPC holder index is ${state} for ${data.token} in ${data.pool}; ${retry_hint}`;
  if (data.fallback) {
    return `Routescan failed (${data.explorer_error!.reason}); ${summary}`;
  }
  return summary;
}

function holders_source_label(data: HoldersSummaryData): string {
  if (data.source === "routescan") {
    if (data.cached) return "cached";
    return "fresh";
  }
  if (data.fallback) return "rpc fallback";
  return "rpc index";
}

function holders_subject(data: HoldersSummaryData): string {
  if (data.wrapped && data.wrapper !== null) {
    return `wrapped ${data.mode} holder(s) for ${data.wrapper.symbol} (${data.token})`;
  }
  return `${data.mode} holder(s) for ${data.token}`;
}

export function render_get_holders(data: HoldersSummaryData): string {
  if (data.holders === null) {
    return render_holders_pending(data);
  }
  const details = join_fragments([
    holders_source_label(data),
    data.stale === true && "stale",
    data.has_more && "more available",
  ]);
  const subject = holders_subject(data);
  return `${data.holders.length} ${subject} in ${data.pool} (${details})`;
}

export function render_get_rates(
  data: { block_number: number; pools: Array<{ tokens: unknown[] }> },
  args: { token?: string },
): string {
  const { block_number, pools } = data;
  if (args.token) {
    return `Rates for ${args.token.toUpperCase()} across ${pools.length} pool(s) at block ${block_number}`;
  }
  const count = pools.reduce((total, pool) => total + pool.tokens.length, 0);
  return `Rates for ${count} token market(s) across ${pools.length} pool(s) at block ${block_number}`;
}

type CapsSummaryData = {
  user: string | null;
  block_number: number;
  pools: unknown[];
};

export function render_get_caps(data: CapsSummaryData): string {
  const { user, block_number, pools } = data;
  const user_scope = user === null ? "" : ` for ${user}`;
  return `Caps for ${pools.length} pool(s)${user_scope} at block ${block_number}`;
}

type OracleSummaryData = {
  pool: { name: string };
  oracle: { name: string };
  fresh: boolean | null;
  stale: boolean | null;
  partial: boolean;
  block_number: number;
};

export function render_get_oracle(data: OracleSummaryData): string {
  const { pool, oracle, fresh, stale, partial, block_number } = data;
  const partial_label = partial ? " (partial)" : "";
  return `Oracle ${oracle.name} for ${pool.name}: fresh=${fresh} stale=${stale}${partial_label} at block ${block_number}`;
}

type PowDifficultySummaryData =
  | {
    mode: "liquidate";
    pool: { name: string };
    partial_exp: number;
    difficulty: string;
    block_number: number;
  }
  | {
    mode: "supply" | "borrow";
    pool: { name: string };
    tokens: unknown[];
    block_number: number;
  };

export function render_get_pow_difficulty(
  data: PowDifficultySummaryData,
): string {
  const { pool, block_number } = data;
  if (data.mode === "liquidate") {
    return `Liquidation PoW difficulty in ${pool.name} at partial_exp=${data.partial_exp} is ${data.difficulty} (block ${block_number})`;
  }
  return `${data.mode} PoW difficulty in ${pool.name} for ${data.tokens.length} token(s) at block ${block_number}`;
}

export function render_list_roles_not_ready(
  data: { acma: string; status: string; scope: string },
): string {
  const { acma, status, scope } = data;
  return `ACMA ${acma}: role index is not ready (${status}) for ${scope}; retry shortly`;
}

export function render_list_roles_outside(
  data: {
    acma: string;
    want_from: number;
    want_to: number;
    coverage_from: number;
    coverage_to: number;
    scope: string;
  },
): string {
  const { acma, want_from, want_to, coverage_from, coverage_to, scope } = data;
  return `ACMA ${acma}: requested range ${want_from}..${want_to} is outside indexed coverage ${coverage_from}..${coverage_to} for ${scope}`;
}

type RolesSummaryData = {
  acma: string;
  role_count: number;
  target_count: number;
  scope: string;
  covered_from: number;
  covered_to: number;
  partial: boolean;
  reason: string | null;
  deploy: number | null;
  coverage_from: number;
  coverage_to: number;
};

export function render_list_roles(data: RolesSummaryData): string {
  const {
    acma,
    role_count,
    target_count,
    scope,
    covered_from,
    covered_to,
    partial,
    reason,
    deploy,
    coverage_from,
    coverage_to,
  } = data;
  const header =
    `ACMA ${acma}: ${role_count} role(s), ${target_count} target(s) for ${scope} over blocks ${covered_from}..${covered_to}`;
  if (!partial) return header;
  const deploy_label = deploy ?? "unknown";
  return `${header} (partial; reason=${reason}; deploy=${deploy_label}; indexed=${coverage_from}..${coverage_to})`;
}

type EventsSummaryData = {
  query: { range_defaulted: boolean };
  events: unknown[];
  scan: { complete: boolean; decode_failures: number };
};

export function render_get_events(data: EventsSummaryData): string {
  const { query, events, scan } = data;
  const returned = events.length;
  const scope = query.range_defaulted ? " within the default last 7 days" : "";
  const sentences: string[] = [];

  if (returned === 0 && scan.complete) {
    sentences.push(`No matching events${scope}.`);
  } else if (returned === 0) {
    sentences.push(
      `No matching events in the scanned portion${scope}; continue with next_cursor.`,
    );
  } else {
    const event_count = counted(returned, "event", "events");
    sentences.push(`Returned ${event_count}${scope}.`);
    if (!scan.complete) {
      sentences.push("More history remains; use next_cursor.");
    }
  }

  if (scan.complete && query.range_defaulted) {
    sentences.push("Older history requires an explicit from or from_block.");
  }
  if (scan.decode_failures > 0) {
    const failures = counted(
      scan.decode_failures,
      "matched log",
      "matched logs",
    );
    sentences.push(`${failures} could not be decoded.`);
  }
  return sentences.join(" ");
}

export function render_get_pool_config(
  data: {
    pool: { name: string };
    tokens: unknown[];
    oracle: { name: string };
    block_number: number;
  },
): string {
  const { pool, tokens, oracle, block_number } = data;
  return `Pool ${pool.name}: config for ${tokens.length} token(s), oracle ${oracle.name}, block ${block_number}`;
}

export function render_get_vault(
  data: { block_number: number; pools: Array<{ tokens: unknown[] }> },
): string {
  const { block_number, pools } = data;
  const count = pools.reduce((total, pool) => total + pool.tokens.length, 0);
  return `Vaults for ${count} token(s) across ${pools.length} pool(s) at block ${block_number}`;
}

export function render_list_event_types(
  data: { events: ReadonlyArray<Record<string, unknown>> },
): string {
  const { events } = data;
  const names = events.map((event) => String(event.type)).join(", ");
  return `Supported event types: ${names}`;
}

export function render_get_skill(data: { content: string }): string {
  return data.content;
}
