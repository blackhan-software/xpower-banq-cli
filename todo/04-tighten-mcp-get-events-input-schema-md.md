# 04 — Align MCP `get_events` input schema and validation

Priority: **md**

## Problem

`get_events` registration in `banq-mcp-cmd/index.ts` uses mostly loose `z.string()` /
`z.number()` fields and casts the args to `GetEventsArgs`, while the handler in
`banq-mcp-cmd/get-events.ts` performs manual validation. Other MCP tools use shared strict
schemas (`ADDRESS`, `POOL`, `TOKEN`, `RUN`, enums, realistic bounds).

Relevant locations:

- `banq-mcp-cmd/index.ts` (`get_events` registration)
- `banq-mcp-cmd/get-events.ts` (`new_query`, `address_arg`, `block_bound`, `parse_time`,
  `normalize_types`)
- `banq-mcp-cmd/tool/schema.ts` (existing shared schemas)

## Impact

- MCP clients see weak machine-readable schemas, so invalid values are only rejected at runtime
  with less discoverable errors.
- Validation rules are duplicated between schema and handler, increasing drift risk.
- `types`/`order`/`run`/timestamp/limit constraints are not advertised consistently.

## Proposed changes

1. Use shared strict schemas in the `get_events` tool registration:
   - `pool: POOL.optional()`
   - `token: TOKEN.optional()`
   - `user: ADDRESS.optional()`
   - `run: RUN.optional()`
   - `types: z.array(z.string()).optional()` (or enum of known event types if catalogue is
     static/exported)
   - `limit: z.number().int().min(1).max(100).optional()`
   - `order: z.enum(["asc", "desc"]).optional()`
   - timestamp schema with RFC 3339 + timezone validation or keep explicit documented string
     check if Zod regex is unwieldy.
   - `from_block`/`to_block`: non-negative integers.
2. Remove duplicated checks from `get-events.ts` where schema now guarantees them; retain
   cross-field checks (range ordering, cursor conflicts, discovery-dependent token names).
3. Export/derive valid event types from `contract/events/event-catalogue.ts` rather than
   maintaining a second list if practical.
4. Add tests that invalid tool inputs produce a structured `invalid_argument` failure envelope.

## Acceptance criteria

- MCP tool schema rejects invalid pool/address/run/order/limit/block values before handler logic
  when used through the SDK.
- Handler still returns structured `McpError("invalid_argument", ...)` for semantic errors.
- No valid request behavior changes.
- Schema definitions stay single-sourced in `banq-mcp-cmd/tool/schema.ts` or tool registration.

## Tests

- Extend `banq-mcp-cmd/get-events.test.ts` and/or `banq-mcp-cmd/index.test.ts` for schema
  validation and structured error output.
- Verify both direct handler calls and MCP transport calls remain covered.

## Notes / risks

Zod schemas are also used by SDK client-side validation; ensure timestamp/address checks can be
represented without rejecting previously accepted valid values (for example lowercase or
mixed-case addresses).
