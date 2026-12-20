import { assertEquals } from "@std/assert";

import { McpError } from "../../banq-mcp/mcp-errors.ts";
import { respond } from "../tool/schema.ts";
import {
  display_error,
  render_error,
  render_tool_error,
  tool_error,
  ToolError,
} from "./errors.ts";

Deno.test("errors: validation messages", () => {
  assertEquals(
    render_error("unknown_pool", { pool: "P999", valid: "P000, P001" }),
    "unknown pool: P999 (valid: P000, P001)",
  );
  assertEquals(
    render_error("token_not_in_pool", {
      token: "0xabc",
      valid: "APOW, XPOW",
    }),
    "token 0xabc is not in this pool (valid: APOW, XPOW)",
  );
  assertEquals(
    render_error("unknown_token", { token: "NOPE", valid: "APOW, XPOW" }),
    "unknown token: NOPE (valid: APOW, XPOW)",
  );
  assertEquals(
    render_error("unknown_source", { source: "bad" }),
    "unknown source: bad (valid: auto, routescan, rpc)",
  );
  assertEquals(render_error("types_empty", {}), "types must not be empty");
  assertEquals(
    render_error("holders_limit_range", { max: 100 }),
    "limit must be an integer between 1 and 100",
  );
  assertEquals(
    render_error("holders_page_positive", {}),
    "page must be a positive integer",
  );
  assertEquals(
    render_error("holders_wrapped_supply_only", {}),
    "wrapped holders are only available for supply mode; wrappers wrap supply positions",
  );
});

Deno.test("errors: event argument and timeout messages", () => {
  assertEquals(
    render_error("timestamp_format", { name: "from" }),
    "from must be an RFC 3339 timestamp with a timezone",
  );
  assertEquals(
    render_error("timestamp_invalid", { name: "to" }),
    "to is not a valid timestamp",
  );
  assertEquals(
    render_error("address_not_evm", { name: "user" }),
    "user must be an EVM address",
  );
  assertEquals(
    render_error("address_invalid", { name: "user" }),
    "user is not a valid address",
  );
  assertEquals(
    render_error("cursor_exclusive", {}),
    "cursor is exclusive; do not combine it with query arguments",
  );
  assertEquals(
    render_error("events_no_contracts", {}),
    "no historical contracts match",
  );
  assertEquals(
    render_error("events_no_contracts", { pool: "P000", run: "v11a" }),
    "no historical contracts match pool P000 run v11a",
  );
  assertEquals(
    render_error("events_no_contract_types", {}),
    "no historical contracts implement the selected event types",
  );
  assertEquals(
    render_error("timeout_anchor_verification", {}),
    "anchor verification exceeded the event budget",
  );
  assertEquals(
    render_error("timeout_default_range_resolution", {}),
    "default event range resolution timed out before scanning; retry the query",
  );
  assertEquals(
    render_error("timeout_time_range_resolution", {}),
    "time range resolution exceeded the event budget; narrow the time range or use explicit block bounds",
  );
  assertEquals(
    render_error("timeout_contract_lookup", {}),
    "contract lookup exceeded the event budget; narrow pool, run, or types",
  );
  assertEquals(
    render_error("timeout_budget_exhausted", {}),
    "event budget exhausted before scanning; narrow pool, run, or types",
  );
  assertEquals(
    render_error("timeout_enrichment", {}),
    "event enrichment exceeded the tool budget",
  );
  assertEquals(
    render_error("stale_unavailable_v11a", {}),
    "stale() is unavailable on v11a",
  );
});

Deno.test("errors: numeric and oracle messages", () => {
  assertEquals(
    render_error("position_aggregate_timeout", {
      timeout_ms: 1000,
      completed: 1,
      total: 3,
      active: "P001:tokens, P002:tokens",
    }),
    "get_position aggregate read exceeded 1000ms after completing 1/3 pool(s); active: P001:tokens, P002:tokens",
  );
  assertEquals(
    render_error("position_aggregate_timeout", {
      timeout_ms: 1000,
      completed: 0,
      total: 1,
      active: "",
    }),
    "get_position aggregate read exceeded 1000ms after completing 0/1 pool(s); active: unknown",
  );
  assertEquals(
    render_error("amount_required", { mode: "supply" }),
    "amount is required for supply; pass the token amount in whole units",
  );
  assertEquals(
    render_error("invalid_amount_decimals", { decimals: 18, amount: "x" }),
    "invalid amount for 18 decimals: x",
  );
  assertEquals(
    render_error("amount_not_positive", {}),
    "amount must be greater than 0",
  );
  assertEquals(
    render_error("oracle_arg_required", {}),
    "pass either `pool` or `oracle`",
  );
  assertEquals(
    render_error("oracle_pair_required", {}),
    "pass both `source` and `target`, or neither",
  );
  assertEquals(
    render_error("oracle_pool_mismatch", {
      oracle: "T001",
      pool: "P000",
      actual: "T000",
    }),
    "oracle T001 does not match pool P000 (uses T000)",
  );
  assertEquals(
    render_error("oracle_quotes_failed", { detail: "A->B: revert" }),
    "oracle quotes failed: A->B: revert",
  );
  assertEquals(
    render_error("oracle_pool_not_pair", {}),
    "pool does not have two tokens to quote",
  );
  assertEquals(
    render_error("unknown_oracle", { oracle: "T9", valid: "T000, T001" }),
    "unknown oracle: T9 (valid: T000, T001)",
  );
  assertEquals(
    render_error("oracle_no_pool", { oracle: "T001" }),
    "oracle T001 is not associated with a configured pool; pass `pool` instead",
  );
});

Deno.test("errors: roles and wrappers", () => {
  assertEquals(
    render_error("acma_not_discovered", {}),
    "ACMA address was not discovered",
  );
  assertEquals(
    render_error("roles_range_inverted", { from_block: 20, to_block: 10 }),
    "from_block 20 is after to_block 10",
  );
  assertEquals(
    render_error("wrapper_missing", { symbol: "APOW" }),
    "APOW has no wrapper (no_wrapper)",
  );
  assertEquals(
    render_error("wrapper_invalid_address", { symbol: "APOW" }),
    "APOW has an invalid wrapper address",
  );
  assertEquals(
    render_error("wrapper_unavailable", { symbol: "APOW" }),
    "APOW wrapper is unavailable (wrapper_unavailable)",
  );
  assertEquals(
    render_error("wrapper_asset_mismatch", {
      wrapper: "0xw",
      asset: "0xA",
      position: "0xB",
      symbol: "APOW",
    }),
    "wrapper 0xw wraps 0xA, not the supply position 0xB for APOW",
  );
});

Deno.test("errors: tool_error carries code/params and rendered message", () => {
  const error = tool_error("invalid_argument", "unknown_pool", {
    pool: "P999",
    valid: "P000",
  });
  assertEquals(error instanceof McpError, true);
  assertEquals(error instanceof ToolError, true);
  assertEquals(error.reason, "invalid_argument");
  assertEquals(error.code, "unknown_pool");
  assertEquals(error.params, { pool: "P999", valid: "P000" });
  assertEquals(error.message, "unknown pool: P999 (valid: P000)");
  assertEquals(render_tool_error(error), error.message);
  assertEquals(display_error(error), error.message);
  assertEquals(display_error(new McpError("timeout", "shared")), "shared");
  assertEquals(display_error(new Error("plain")), "plain");
});

Deno.test("errors: respond renders ToolError at the boundary and clips", async () => {
  const result = await respond(() =>
    Promise.reject(
      tool_error("invalid_argument", "unknown_token", {
        token: "NOPE",
        valid: "A".repeat(600),
      }),
    )
  );
  assertEquals(result.isError, true);
  const structured = result.structuredContent as {
    reason: string;
    message: string;
  };
  assertEquals(structured.reason, "invalid_argument");
  assertEquals(structured.message.length, 512);
  assertEquals(structured.message.endsWith("…"), true);
  const content = result.content as Array<{ text: string }>;
  assertEquals(content[0].text, structured.message);
});
