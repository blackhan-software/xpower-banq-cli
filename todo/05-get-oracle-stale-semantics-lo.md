# 05 — Oracle `fresh`/`stale` fields can appear contradictory

**Priority:** lo  
**Status:** observed on Avalanche mainnet (`43114`), run `v11c`, 2026-12-17  
**Area:** `banq-mcp-cmd/get-oracle.ts`, `banq-mcp-cmd/get-oracle-feed.ts`, `contract/read/oracle.ts`

## Problem

The `get_oracle` response exposes top-level and per-direction `fresh`/`stale` booleans alongside feed age, `limit_s`, and retwap sample age. In one observed response, a direction reported `fresh=false, stale=false` while its feed age was about 7.4 hours and `limit_s` was 3600 seconds; the opposite direction and top-level reported `stale=true`. Without a documented distinction, this reads as an internal contradiction and makes it hard for callers to decide whether a quote is usable.

## Observed evidence

For P000 / oracle T000 around block `103394907`:

- Top-level: `fresh=false`, `stale=true`.
- APOW→XPOW direction: `fresh=false`, `stale=true`, feed `updated_at` age ~26,758 s, `limit_s=3600`, retwap sample age days.
- XPOW→APOW direction: `fresh=false`, `stale=false`, feed `updated_at` age ~26,758 s, `limit_s=3600`, retwap sample age ~8,409 s.
- Top-level `stale` is `directions.some(d => d.stale === true)`; `direction()` reads `fresh` and `stale` from the oracle contract's `fresh()`/`stale()` calls via `fresh_of`/`stale_of`.
- `fresh`/`stale` are therefore protocol-contract concepts, while feed age is a separate off/on-chain feed observation; the tool does not explain or expose any distinction between contract staleness and feed staleness.

## Expected behavior

- Define and document the exact semantics of:
  - direction `fresh` = contract/oracle fresh state,
  - direction `stale` = contract/oracle stale state,
  - feed age vs `limit_s`,
  - retwap sample age/status.
- Ensure top-level aggregation is explicitly documented (e.g. all directions fresh, any direction stale, partial behavior).
- If `fresh=false, stale=false` is a legitimate contract intermediate state, expose a reason/semantic explanation or additional feed-freshness field; if it is a computation bug, make stale/fresh internally consistent under the protocol's definition.
- Do not silently change on-chain truth; the fix may be naming, documentation, additional fields, or correct fallback behavior depending on contract semantics.

## Investigation questions

1. What do the oracle contract's `fresh()` and `stale()` functions actually mean on v11c, and what state produces `fresh=false, stale=false`?
2. Should feed-age staleness (age vs `limit_s`) affect the top-level `fresh`/`stale` flags, or should it remain a separate signal? The observed feed age exceeded `limit_s` on both directions while contract `stale()` differed.
3. Is retwap sample age intended to drive staleness, or is it diagnostic only?
4. Are top-level `fresh`/`stale` rules for partial directions and mixed directions documented anywhere in `spec/` or the tool description?

## Requirements

1. Document the contract/API semantics in `get_oracle` tool description and/or response fields; preferably include explicit names such as `feed_fresh`/`feed_stale` if feed-age freshness is distinct.
2. Add contract-level tests covering all combinations of `fresh()`/`stale()` and feed/sample ages, including `fresh=false, stale=false`.
3. If the current mapping of contract booleans is wrong (e.g. stale should reflect something else), fix the mapping and top-level aggregation; otherwise add a regression test proving the observed combination is expected and explain it in output/help.
4. Preserve existing fields for compatibility unless a deliberate schema revision is approved.

## Acceptance criteria

- [ ] A reader can determine from the tool description/response why `fresh=false` and `stale=false` can coexist, or that combination is eliminated by a corrected calculation.
- [ ] Top-level `fresh`/`stale` aggregation rules are explicit and covered by tests for all-fresh, all-stale, mixed, and partial responses.
- [ ] Feed age vs `limit_s` behavior is covered by tests and not conflated with contract freshness.
- [ ] Existing oracle tests pass; new tests cover the T000-like mixed direction case.

## Test plan

- Extend `banq-mcp-cmd/get-oracle.test.ts` with a fixture returning `fresh=false, stale=false` for one direction and `stale=true` for the other; assert top-level fields and documented semantics.
- Inspect contract read helpers/ABI in `contract/read/oracle.ts` and `contract/read/contracts.ts`; add comments/tests for `fresh_of`/`stale_of`.
- Optionally re-query T000 on mainnet and compare feed age, sample age, and contract flags.

## Out of scope

- Changing oracle prices, TWAP/retwap mechanics, or refresh transactions.
- Hiding stale quotes; callers still need the safety signal.
