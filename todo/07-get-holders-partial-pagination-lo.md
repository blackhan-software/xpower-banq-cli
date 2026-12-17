# 07 — `get_holders.partial` conflates pagination truncation with indexing/incomplete data

**Priority:** lo  
**Status:** observed on Avalanche mainnet (`43114`), run `v11c`, 2026-12-17  
**Area:** `banq-mcp-cmd/get-holders.ts`, `banq-mcp-cmd/index.ts`

## Problem

`get_holders` sets `partial=true` whenever a page is truncated by `limit`/`has_more`, even when the source is fully healthy and the page is simply paginated. The tool description associates `partial` with indexing/warm-up status, so callers cannot reliably distinguish “the index is incomplete/stale” from “you asked for page 1 with limit 5 and more rows exist.”

## Observed evidence

- P000 APOW supply via Routescan:
  - `limit=5`: 5 holders returned, `has_more=true`, `partial=true`, `status=...` reported as partial/truncated;
  - `limit=100`: all 13 holders returned, `has_more=false`, `partial=false`.
- P000 XPOW supply via Routescan:
  - `limit=5`: 3 holders (all available), `has_more=false`, `partial=false`;
  - `limit=1`: 1 holder, `has_more=true`, `partial=true`.
- P000 XPOW wrapped supply:
  - `limit=5`: 5 holders, `has_more=true`, `partial=true`;
  - `limit=100`: 5 holders, `has_more=false`, `partial=false`.
- RPC source warm-up returns `status="indexing"`, `partial=true`, `holders=null`.
- Current code computes `partial` as `has_more || snapshot.partial || stale` (and for Routescan/wrapped, `has_more || ...`), conflating page completeness with source/index completeness.

## Expected behavior

Define distinct, documented signals. Preferred contract:

- `has_more` / `page` / `limit` describe pagination truncation;
- `partial` should mean the underlying holder data set is incomplete/unreliable (indexing, stale, skipped/undecodable entries, conversion failure), not merely that the caller requested a small page;
- `status` should clearly reflect `indexing`/`stale`/`error`/`ready` (or `partial` only for genuinely incomplete data);
- Alternatively, if `partial` is intentionally “result page is a subset,” update all tool docs and add a separate `index_status`/`metadata_complete` field so callers can distinguish source health from pagination.

## Requirements

1. Choose and document the semantic contract for `partial`, `has_more`, `status`, `stale`, and `scan.range_covered` in the `get_holders` tool description and types.
2. Update all result branches in `banq-mcp-cmd/get-holders.ts`:
   - Routescan unwrapped path (`has_more || page_result.skipped > 0`),
   - Routescan wrapped path (same + `conversion_failed`),
   - RPC fallback/warmed path (`snapshot.partial || stale`, etc.),
   so pagination does not masquerade as indexing/incomplete index if that is the chosen contract.
3. Preserve `has_more` pagination behavior and existing page invariants.
4. Update tests to explicitly cover healthy paginated pages, complete pages, wrapped pages, and indexing/stale RPC snapshots.

## Acceptance criteria

- [ ] With a healthy Routescan source and `limit < total`, callers can distinguish “more rows exist” from “source/index incomplete” using documented fields. With the preferred contract, `has_more=true` and `partial=false`; with the alternative contract, the extra health field makes the distinction unambiguous.
- [ ] With a complete page (`has_more=false`), `partial`/status remains ready/non-partial as today.
- [ ] With an indexing or stale RPC snapshot, `status`/`partial` clearly signal data incomplete and `holders=null` or stale metadata is preserved.
- [ ] Wrapped conversion failures and skipped/undecodable entries still mark data incomplete.
- [ ] Tool description, structured type docs, and tests match the chosen semantics.

## Test plan

- Update `banq-mcp-cmd/get-holders.test.ts` assertions for the `limit=5`/`has_more=true` and `limit=100`/complete cases, plus wrapped and RPC indexing cases.
- Add a fixture with skipped rows or conversion failure to ensure genuine data incompleteness still surfaces.
- Update `banq-mcp-cmd/index.ts` description and any README/spec text if present.
- Run `npm test`, `deno check`, and `deno fmt --check`.

## Out of scope

- Changing Routescan pagination, cache TTL, or holder sorting.
- Fixing the RPC index warm-up status itself; see `03-get-holders-rpc-index-warming-hi.md`.
