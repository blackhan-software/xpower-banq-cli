# 04 — `get_position(user)` without `pool` intermittently hits the 30-second timeout

**Priority:** md  
**Status:** observed on Avalanche mainnet (`43114`), run `v11c`, 2026-12-17  
**Area:** `banq-mcp-cmd/get-position.ts`

## Problem

An aggregate `get_position({user})` call without `pool` timed out once at the server's tool timeout (`tool call exceeded 30000ms`). Subsequent identical calls succeeded in roughly 3.2–4.3 seconds. The occasional failure means an otherwise valid all-pool query can fail with a hard timeout under normal RPC conditions.

## Observed evidence

- `get_position({user:"0x6a623c5958B7Ce822B4EE7F21B83021eF7581cB4"})` returned `tool call exceeded 30000ms` with latency ~30.14 s.
- Three follow-up calls with identical arguments succeeded in 4.32 s, 3.37 s, and 3.24 s, returning 14 positions across 7 pools.
- Single-pool calls for the same user were fast and correct.
- Other aggregate tools (`get_caps`, `get_health`, `get_rates`, `get_vault`, `list_pools`, `get_pow_difficulty`) use the same 30-second aggregate timeout constant in `banq-mcp-cmd/`, so a shared timeout/fan-out issue is plausible.

## Expected behavior

- `get_position(user)` without `pool` should reliably return all configured pools without hitting the internal 30-second aggregate timeout under healthy RPC conditions, including when some pools have no positions.
- If the query cannot complete within its deadline, the failure should be a clear, bounded timeout/partial-result policy rather than a silent RPC-fan-out timeout.
- A single slow pool should not prevent useful results from other pools if a partial-result contract is adopted; at minimum, bounded concurrency and timeout behavior should be deterministic.

## Likely root cause / investigation

`banq-mcp-cmd/get-position.ts` sets `AGGREGATE_TIMEOUT_MS = 30_000` and wraps the aggregate path in `ctx.call(..., aggregate ? AGGREGATE_TIMEOUT_MS : undefined)`.

The all-pool branch loops pools sequentially:

```ts
for (const pool of pools) {
  const POOL = pool_contract(ctx, pool.address);
  const tokens = ...
  const positions = await Promise.all(tokens.map(...));
  out.push(...);
}
```

Each pool requires multiple contract reads, and pools are not fetched concurrently. Under public-RPC latency variance, sequential fan-out can exceed 30 s. It is also possible the timeout came from a slow `getBlockNumber` or wrapper read inside one pool; capture timings per pool to distinguish.

## Requirements

1. Measure per-pool and per-token latency for the all-pool path, including inactive pools, to confirm whether sequential pool iteration or an individual RPC call causes the timeout.
2. Reduce aggregate latency where safe, e.g. bounded-concurrency pool fetching (respecting the provider/failover and existing RPC pacing conventions) instead of strictly sequential pool calls. Do not introduce unbounded parallelism.
3. Preserve the overall 30-second aggregate deadline and single-pool behavior; if partial results are supported, define which fields indicate incomplete pools and ensure consumers can distinguish partial from complete.
4. Check the same aggregate pattern in other tools sharing `AGGREGATE_TIMEOUT_MS` and apply a consistent fix if they share the risk (at minimum add regression coverage).
5. Add timeout/failure logging or testable error context so future 30-second failures identify whether the pool loop, block read, or wrapper read consumed the budget.

## Acceptance criteria

- [ ] Repeated all-pool `get_position({user})` calls (including an unknown/empty user and a user with positions in multiple pools) do not hit the 30-second timeout under the standard test RPC latency fixture.
- [ ] A simulated slow pool demonstrates bounded concurrency/deadline behavior and does not hang indefinitely.
- [ ] Single-pool `get_position({user,pool})` results remain unchanged.
- [ ] Any shared aggregate-tool regression tests cover the chosen concurrency/timeout behavior.
- [ ] Tests assert the error/timeout contract (complete response vs explicit partial/timeout response).

## Test plan

- Add a fixture test in `banq-mcp-cmd/get-position.test.ts` that delays one pool's reads and verifies bounded concurrency/timeout behavior and deterministic output or error.
- Add a mainnet smoke/repro run with 10 spaced all-pool calls and record latency percentiles.
- Inspect other aggregate tools' tests for shared coverage; add a common helper/test if concurrency is centralized.
- Run `npm test`, `deno check`, and `deno fmt --check`.

## Out of scope

- Changing position accounting, lock calculations, or wrapper conversion logic.
- Increasing the timeout as the only fix without addressing fan-out or error reporting.
