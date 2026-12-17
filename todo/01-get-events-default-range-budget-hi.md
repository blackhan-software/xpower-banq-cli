# 01 — `get_events` default range resolution intermittently fails

**Priority:** hi  
**Status:** observed on Avalanche mainnet (`43114`), run `v11c`, 2026-12-17  
**Area:** `banq-mcp-cmd/get-events.ts`, `banq-mcp/mcp-events.ts`

## Problem

`get_events` advertises that, without a lower time/block bound, it queries the seven days before the anchored upper block. Identical default-range requests intermittently fail before scanning with:

`time range resolution exceeded the event budget; pass from_block/to_block or narrow the time range`

The failure appears tied to transient block/timestamp lookup latency, not to invalid arguments, and the same request can succeed seconds later.

## Observed evidence

Cases run in the same test suite:

- First `get_events({})` returned the time-range budget error.
- A later identical `get_events({})` returned 6 events and then 9 events, with `stopped_by="budget"` and a `next_cursor`.
- `get_events({pool:"P004", limit:2})` returned the same error once; a later identical request succeeded with 0 events in the scanned portion and a cursor.
- Default-range calls that did not hard-fail returned an incomplete page with `next_cursor` and `stopped_by="budget"`, which is documented behavior; the hard error is not.

## Expected behavior

- Default-range event queries must not fail merely because timestamp/range resolution crosses a fixed budget under ordinary RPC latency.
- If resolution genuinely cannot complete within the tool budget, the result should be a documented, deterministic incomplete/retryable response (with range/cursor metadata), not a misleading instruction that only explicit block ranges work.
- Successful default queries must continue to return the documented seven-day anchored range and cursor pagination.
- Explicit `from_block`/`to_block` and `from`/`to` behavior must remain unchanged.

## Likely root cause

`banq-mcp-cmd/get-events.ts` defines `RANGE_RESOLUTION_BUDGET_MS = 10_000` and wraps `new_query(ctx, args)` in `timeout_after(...)`. `new_query` calls `ctx.events.resolve_range(...)` in `banq-mcp/mcp-events.ts`.

`resolve_range` resolves omitted bounds by calling `#lower_bound` over block timestamps; for default queries it performs a lower-bound lookup for `anchor.timestamp - window_days * 86_400` after reading the head block. The resolution performs multiple sequential block reads. When public RPC block lookups are slow, the 10-second wrapper can reject even though scanning has not started. Cached blocks are not sufficient to make the default lookup deterministic under latency spikes.

## Requirements

1. Instrument or benchmark `resolve_range` for default queries and identify how many block reads and how much wall time the seven-day lower-bound resolution takes.
2. Make default-range resolution robust to transient RPC latency. Preferred approach: cache/coalesce resolved block timestamps or default-range anchor-to-lower-bound results, and/or use a budget that covers the expected binary/interpolation search with bounded retries.
3. If the fixed 10-second tool deadline must remain, return a structured, retryable outcome that preserves the documented default-range contract instead of throwing a generic hard error. Do not silently narrow the range without reporting `range_defaulted` and the actual range.
4. Keep explicit block/time-range resolution fast and unchanged.
5. Ensure the timeout error path still protects against genuinely hung RPC calls; do not remove the overall tool deadline.

## Acceptance criteria

- [ ] Repeated `get_events({})` calls on the mainnet fixture succeed rather than returning `time range resolution exceeded the event budget` when block reads are healthy but moderately slow.
- [ ] `get_events({pool:"P004", limit:2})` succeeds consistently in the same conditions.
- [ ] A test with artificially delayed block/timestamp reads either completes within the configured budget through caching/fallback or returns a documented retryable structured response, never the current misleading "pass from_block/to_block" failure.
- [ ] Default queries still report the seven-day anchored range and a cursor when `stopped_by="budget"`.
- [ ] Explicit ranges and invalid-time/block-range errors retain current behavior.

## Test plan

- Add tests in `banq-mcp-cmd/get-events.test.ts` using a fixture provider that delays `getBlock` responses past the current `RANGE_RESOLUTION_BUDGET_MS` threshold; assert the default query outcome and `range_defaulted` metadata.
- Add a repeated-call test that verifies the second default query benefits from any new timestamp/range cache.
- Retest the mainnet commands that previously failed:
  - `get_events({})` several times with pacing;
  - `get_events({pool:"P004",limit:2})` several times;
  - an explicit block range (`from_block`/`to_block`) to confirm no regression.
- Run `npm test`, `deno check`, and `deno fmt --check`.

## Out of scope

- Changing event scanning/chunk tuning or event decoding.
- Making default queries scan unbounded history; seven-day default bounds remain required.
