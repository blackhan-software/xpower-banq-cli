import { error_message, McpError } from "../../banq-mcp/mcp-errors.ts";

/**
 * Catalogue of model-facing tool error messages. Tool logic throws stable
 * reason codes plus typed parameters; only this module owns the wording.
 */
const TEMPLATES = {
  unknown_pool: (p: { pool: string; valid: string }) =>
    `unknown pool: ${p.pool} (valid: ${p.valid})`,
  token_not_in_pool: (p: { token: string; valid: string }) =>
    `token ${p.token} is not in this pool (valid: ${p.valid})`,
  unknown_token: (p: { token: string; valid: string }) =>
    `unknown token: ${p.token} (valid: ${p.valid})`,
  stale_unavailable_v11a: (_: Record<string, never>) =>
    "stale() is unavailable on v11a",
  timestamp_format: (p: { name: string }) =>
    `${p.name} must be an RFC 3339 timestamp with a timezone`,
  timestamp_invalid: (p: { name: string }) =>
    `${p.name} is not a valid timestamp`,
  address_not_evm: (p: { name: string }) => `${p.name} must be an EVM address`,
  address_invalid: (p: { name: string }) => `${p.name} is not a valid address`,
  types_empty: (_: Record<string, never>) => "types must not be empty",
  cursor_exclusive: (_: Record<string, never>) =>
    "cursor is exclusive; do not combine it with query arguments",
  timeout_anchor_verification: (_: Record<string, never>) =>
    "anchor verification exceeded the event budget",
  timeout_default_range_resolution: (_: Record<string, never>) =>
    "default event range resolution timed out before scanning; retry the query",
  timeout_time_range_resolution: (_: Record<string, never>) =>
    "time range resolution exceeded the event budget; narrow the time range or use explicit block bounds",
  timeout_contract_lookup: (_: Record<string, never>) =>
    "contract lookup exceeded the event budget; narrow pool, run, or types",
  timeout_budget_exhausted: (_: Record<string, never>) =>
    "event budget exhausted before scanning; narrow pool, run, or types",
  timeout_enrichment: (_: Record<string, never>) =>
    "event enrichment exceeded the tool budget",
  events_no_contracts: (p: { pool?: string; run?: string }) =>
    `no historical contracts match${
      p.pool === undefined ? "" : ` pool ${p.pool}`
    }${p.run === undefined ? "" : ` run ${p.run}`}`,
  events_no_contract_types: (_: Record<string, never>) =>
    "no historical contracts implement the selected event types",
  position_aggregate_timeout: (
    p: { timeout_ms: number; completed: number; total: number; active: string },
  ) =>
    `get_position aggregate read exceeded ${p.timeout_ms}ms after completing ${p.completed}/${p.total} pool(s); active: ${
      p.active === "" ? "unknown" : p.active
    }`,
  amount_required: (p: { mode: string }) =>
    `amount is required for ${p.mode}; pass the token amount in whole units`,
  invalid_amount_decimals: (p: { decimals: number; amount: string }) =>
    `invalid amount for ${p.decimals} decimals: ${p.amount}`,
  amount_not_positive: (_: Record<string, never>) =>
    "amount must be greater than 0",
  oracle_arg_required: (_: Record<string, never>) =>
    "pass either `pool` or `oracle`",
  oracle_pair_required: (_: Record<string, never>) =>
    "pass both `source` and `target`, or neither",
  oracle_pool_mismatch: (
    p: { oracle: string; pool: string; actual: string },
  ) => `oracle ${p.oracle} does not match pool ${p.pool} (uses ${p.actual})`,
  oracle_quotes_failed: (p: { detail: string }) =>
    `oracle quotes failed: ${p.detail}`,
  oracle_pool_not_pair: (_: Record<string, never>) =>
    "pool does not have two tokens to quote",
  unknown_oracle: (p: { oracle: string; valid: string }) =>
    `unknown oracle: ${p.oracle} (valid: ${p.valid})`,
  oracle_no_pool: (p: { oracle: string }) =>
    `oracle ${p.oracle} is not associated with a configured pool; pass \`pool\` instead`,
  acma_not_discovered: (_: Record<string, never>) =>
    "ACMA address was not discovered",
  roles_range_inverted: (p: { from_block: number; to_block: number }) =>
    `from_block ${p.from_block} is after to_block ${p.to_block}`,
  wrapper_missing: (p: { symbol: string }) =>
    `${p.symbol} has no wrapper (no_wrapper)`,
  wrapper_invalid_address: (p: { symbol: string }) =>
    `${p.symbol} has an invalid wrapper address`,
  wrapper_unavailable: (p: { symbol: string }) =>
    `${p.symbol} wrapper is unavailable (wrapper_unavailable)`,
  wrapper_asset_mismatch: (
    p: { wrapper: string; asset: string; position: string; symbol: string },
  ) =>
    `wrapper ${p.wrapper} wraps ${p.asset}, not the supply position ${p.position} for ${p.symbol}`,
  holders_limit_range: (p: { max: number }) =>
    `limit must be an integer between 1 and ${p.max}`,
  holders_page_positive: (_: Record<string, never>) =>
    "page must be a positive integer",
  holders_wrapped_supply_only: (_: Record<string, never>) =>
    "wrapped holders are only available for supply mode; wrappers wrap supply positions",
  unknown_source: (p: { source: string }) =>
    `unknown source: ${p.source} (valid: auto, routescan, rpc)`,
} as const;

export type ToolErrorCode = keyof typeof TEMPLATES;

type ParamsFor<C extends ToolErrorCode> = Parameters<typeof TEMPLATES[C]>[0];

export function render_error<C extends ToolErrorCode>(
  code: C,
  params: ParamsFor<C>,
): string {
  const template = TEMPLATES[code] as (p: ParamsFor<C>) => string;
  return template(params);
}

/**
 * An error whose wording is derived from its code and parameters. `message` is
 * materialized for logging/legacy callers; the MCP boundary re-renders from
 * `code` and `params` so presentation stays in one place.
 */
export class ToolError extends McpError {
  readonly code: ToolErrorCode;
  readonly params: unknown;

  constructor(
    reason: string,
    code: ToolErrorCode,
    params: unknown,
    message: string,
  ) {
    super(reason, message);
    this.name = "ToolError";
    this.code = code;
    this.params = params;
  }

  render(): string {
    return (render_error as (code: ToolErrorCode, params: unknown) => string)(
      this.code,
      this.params,
    );
  }
}

export function tool_error<C extends ToolErrorCode>(
  reason: string,
  code: C,
  params: ParamsFor<C>,
): ToolError {
  return new ToolError(
    reason,
    code,
    params,
    render_error(code, params),
  );
}

export function render_tool_error(error: ToolError): string {
  return error.render();
}

/**
 * @returns the display message for any error caught in the cmd layer
 */
export function display_error(e: unknown): string {
  if (e instanceof ToolError) return e.render();
  return error_message(e);
}
