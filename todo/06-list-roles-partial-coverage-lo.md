# 06 — `list_roles` permanently reports `partial/partial_coverage`

**Priority:** lo  
**Status:** observed on Avalanche mainnet (`43114`), run `v11c`, 2026-12-17  
**Area:** `banq-mcp-cmd/list-roles.ts`, `banq-mcp/mcp-roles-index.ts`

## Problem

Every `list_roles` response reported `status: "partial"`, `reason: "partial_coverage"`, and `scan.deploy_block: null`, even when the response also reported `indexed_to == head_block`, `lag_blocks: 0`, and `range_covered: true`. This suggests either the ACMA deploy-block lookup never succeeds or the partial-coverage predicate intentionally treats unknown deploy block as partial forever. In either case, the status/reason is misleading: the caller cannot tell “index still warming/backfilling” from “full requested range indexed, deploy provenance unknown.”

Additionally, the no-argument all-pools response was `truncated: true` at 256 roles with no pagination/limit parameter, so callers cannot retrieve roles beyond the cap.

## Observed evidence

| Case | Scan | Output |
|---|---|---|
| `list_roles({})` | `100,571,265..103,395,029`, `indexed_to=103,395,029`, `lag=0`, `range_covered=true` | 256 roles, 59 targets, 1,777 events; `status=partial`, `reason=partial_coverage`, `deploy_block=null`, `truncated=true` |
| `list_roles({pool:"P000"})` | same coverage | 9 roles, 4 member entries, 1 target; `status=partial`, `reason=partial_coverage`, `deploy_block=null`, `truncated=false` |
| `list_roles({window:100})` | last 100 blocks | `events=0`, `roles=2`, `status=partial`, `reason=partial_coverage` |
| `list_roles({pool:"P999"})` | n/a | expected unknown-pool error |

## Likely root cause

In `banq-mcp-cmd/list-roles.ts`:

```ts
const partial = snap.partial || !range_covered ||
  (deploy !== null ? covered_from > deploy : true);
...
reason: partial ? range_reason ?? "partial_coverage" : null,
```

`deploy === null` therefore forces `partial=true` regardless of indexed coverage.

In `banq-mcp/mcp-roles-index.ts`:

```ts
private is_partial(): boolean {
  if (this.deploy_block === null) return true;
  return (this.from_block ?? this.deploy_block) > this.deploy_block;
}
```

`finish_bootstrap()` calls `find_deploy_block(this.provider, this.acma_hex)`. On failure it only logs `ACMA deploy block lookup failed: ...` and returns, leaving `deploy_block` null and `last_error` null in the snapshot; retries happen on later cycles. If `find_deploy_block` repeatedly fails or is slow under the configured RPC, every snapshot remains permanently partial.

## Expected behavior

- `status`/`partial`/`reason` must truthfully distinguish:
  - index warming (no snapshot yet),
  - requested range not yet indexed,
  - deploy-block/backfill provenance unknown,
  - fully indexed coverage ready to serve.
- When the index has full coverage to head and the requested range is covered, absence of a deploy block should be surfaced as an explicit reason (e.g. `deploy_block_unknown`) with `last_error`/retry state rather than an unexplained `partial_coverage`, or deploy resolution should succeed and transition to `ready`.
- `last_error` should retain deploy-lookup failures so callers/operators can diagnose permanent partial status.
- Truncation should be clearly documented and ideally avoidable via pagination/limit or a documented response cap; at minimum `truncated` remains accurate.

## Requirements

1. Reproduce with stderr logging to see why `find_deploy_block` does not resolve/maintain `deploy_block` on mainnet.
2. Persist deploy-lookup failure details in the role-index snapshot (`last_error`, attempted_at) and expose them from `list_roles`.
3. Separate coverage dimensions: `range_covered` (requested vs indexed range) and deploy provenance/backfill coverage. Choose a clear status/reason contract and update `list-roles.ts` and `mcp-roles-index.ts` together.
4. If deploy resolution is required for correctness, make it retry with backoff and ensure successful resolution leads to `status="ready"` when the index is current and not stale.
5. Document `MAX_ROLES`/`MAX_MEMBERS`/`MAX_TARGETS`/`MAX_FUNCTIONS` truncation behavior; consider adding pagination/limit if callers need complete all-pool output.

## Acceptance criteria

- [ ] On a fixture where deploy lookup succeeds and index is current, `list_roles` returns `status="ready"`, `partial=false`, `reason=null`, `range_covered=true`, `deploy_block` populated.
- [ ] On a fixture where deploy lookup fails, the response exposes a distinct reason and non-null deploy error/retry metadata rather than silently reporting `partial_coverage` forever.
- [ ] Requested-range-not-indexed and deploy-unknown cases have separate, documented reasons and tests.
- [ ] `truncated` behavior for all-pools output is covered by a test and documented; if pagination/limit is added, tests cover page boundaries.
- [ ] Pool-scoped output remains unchanged in role counts and content when deploy is resolved.

## Test plan

- Add tests in `banq-mcp/mcp-roles-index.test.ts` for deploy lookup success, repeated failure, and recovery.
- Extend `banq-mcp-cmd/list-roles.test.ts` for `ready` vs partial/deploy-unknown status and reason fields, and for truncated vs non-truncated output.
- Run a mainnet repro with stderr logging to confirm the deploy-search failure reason and, after fix, watch the status transition.
- Run `npm test`, `deno check`, and `deno fmt --check`.

## Out of scope

- Changing ACMA event decoding or role naming.
- Adding new ACMA contracts/roles.
