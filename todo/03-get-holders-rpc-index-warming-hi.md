# 03 — `get_holders(source="rpc")` remains `indexing` with no usable progress

**Priority:** hi  
**Status:** observed on Avalanche mainnet (`43114`), run `v11c`, 2026-12-17  
**Area:** `banq-mcp-cmd/get-holders.ts`, `banq-mcp/mcp-holders-index.ts`

## Problem

`get_holders` advertises an in-memory RPC `Transfer`-log index that warms in the background and returns `status: "indexing"`/`partial` with scan progress until warmed. Explicit `source="rpc"` calls never returned a usable holder list in the test window, even across repeated calls and a later retry in the same server process. Every response had `holders: null`, `scan.*: null`, and `reason: "indexing"`.

The `auto` and `routescan` paths returned correct data and cached results, so the failure is specific to the RPC index path.

## Observed evidence

- `get_holders({pool:"P000", token:"XPOW", mode:"supply", source:"rpc", limit:5})` returned:
  - `status: "indexing"`, `partial: true`, `reason: "indexing"`, `has_more: false`;
  - `holders: null`;
  - `scan.from_block`, `scan.to_block`, `scan.indexed_to`, `scan.head_block`, `scan.deploy_block`, `scan.lag_blocks`, `scan.holder_count` all `null`;
  - `fetch`/cache fields null.
- The same result repeated across separate server processes and within one server process after waits of roughly 45–90 seconds; a further retry still returned `status: "indexing"` and null scan metadata.
- In contrast, `source="auto"`/`routescan` returned 3 XPOW holders and `partial=false`, `status` absent/ready, with normal cache metadata.
- `get_holders` docs state the index is warmed in the background and is used automatically on Routescan failure or directly with `source="rpc"`.

## Expected behavior

- A direct `source="rpc"` request for a target eventually returns `status: "ready"` with holders, or if still warming, exposes meaningful phase/progress metadata (at minimum deploy-block resolution/scanning state and non-null indexes once known).
- The RPC fallback path must be usable on a normal configured RPC endpoint within an explicit, documented budget, or clearly report the limiting phase and retry guidance.
- Interactions between startup prewarm and an interactive `request()` must not starve the requested target or leave it permanently indistinguishable from a hung worker.

## Likely root cause / investigation

`banq-mcp-cmd/get-holders.ts` maps `source === "rpc"` directly to `{ fallback: { error: null } }`, then `fallback_output` calls `ctx.holders_index.request(target_address)` and immediately serializes the current snapshot. `HolderIndex.request()` only enqueues a background state and never awaits I/O.

In `banq-mcp/mcp-holders-index.ts`:

- `new_state` creates `empty_snapshot(address, "indexing")`, whose scan fields are all null.
- `bootstrap` first calls `blockSearch(...)` to resolve the deploy block; the snapshot's `deploy_block`/`from_block` are not populated until that search returns.
- `publish_indexing` is only called during `scan_range` callbacks, so before deploy resolution completes, the response is an indefinite `indexing` snapshot with no progress.
- Background/prewarm concurrency and its interaction with an interactive `request()` should also be checked: `#background_concurrency` defaults to 1 and `#max_concurrency` to 2; verify whether an already-running/prewarming target or `blockSearch` latency is starving the interactive target.
- Logger output (`ACMA`/holder index worker errors) was not captured in this test; capture stderr during a focused repro to see whether `blockSearch`, RPC log scanning, or supply-mismatch retries are failing.

## Requirements

1. Reproduce with stderr logging and measure phases: startup/prewarm target discovery, `blockSearch` duration, first `scan_range` chunk, `publish_indexing`, and `ready`/error publication.
2. Expose scan/phase progress while deploy-block resolution is in flight (e.g., `phase: "resolving_deploy"` plus known head/from fields) instead of returning all-null scan metadata.
3. Ensure an interactive `request()` gets scheduled promptly even while prewarm is active, and avoid duplicate work between prewarm and request for the same target.
4. If deploy-block resolution/log scanning legitimately exceeds the current test window on public RPC, define and document the expected warm-up budget and make timeout/failure observable in the snapshot (`last_error`, phase, retry guidance) rather than leaving `status="indexing"` forever.
5. Preserve the existing safety property that partial balances are never exposed as a ready holder list; do not publish partial holders.

## Acceptance criteria

- [ ] A focused RPC-index test with a fixture provider that resolves deploy block and scans finite Transfer logs reaches `status="ready"` with holder rows, and intermediate snapshots have non-null progress fields.
- [ ] `source="rpc"` on mainnet either reaches a usable holder list within the documented warm-up budget or returns a distinct phase/error with non-null scan metadata and an actionable retry message; it never returns indefinite all-null `indexing` and `holders=null`.
- [ ] `source="auto"` still falls back to RPC when Routescan fails, and `source="routescan"` still does not silently fall back.
- [ ] Prewarm/request concurrency does not starve an interactive target; add tests for both idle and prewarm-busy queues.
- [ ] Existing holder-index tests (`banq-mcp/mcp-holders-index.test.ts`, `banq-mcp-cmd/get-holders.test.ts`) pass or are extended with the new progress/status expectations.

## Test plan

- Reproduce in one persistent `banq-mcp` process with `source="rpc"` and capture stderr timestamps around calls at 0 s, 45 s, 90 s.
- Add unit tests using a controllable fixture provider with a finite log range and deploy-block search; assert progression from `indexing` to `ready` and that scan metadata is populated.
- Add a contention test where prewarm has an active target and an interactive `request()` for another target is issued.
- Run `npm test`, `deno check`, and `deno fmt --check`.

## Out of scope

- Changing Routescan API behavior or its 3-minute cache.
- Replacing the holder index architecture; this spec is about correctness/progress/priority of the existing RPC index.
