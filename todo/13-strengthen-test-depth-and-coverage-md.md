# 13 — Strengthen test depth and cover untested helpers/broadcast behavior

Priority: **md**

## Problem

While the repository has broad test coverage (133 test files, boundary tests, MCP fixtures),
coverage has gaps:

- CLI command tests predominantly exercise dry-run/argument parsing; broadcast paths are mostly
  covered only by a small set of anvil integration tests (which CI currently skips — see issue
  01).
- `banq-mcp-cmd/list-event-types.ts` has no dedicated test file; several helper modules under
  `banq-cli-cmd/tool/` and other layers lack direct tests (for example `rates.ts`, `token.ts`,
  `supply-data.ts`, `quote-mru.ts`, parts of `function/`, `env/`, and `wallet/`).
- Failure-path behavior (revert reason null, provider failure exhaustion, MCP timeout, malformed
  cursors) may be covered only partially.

## Impact

- Regressions in untested helpers or broadcast orchestration may slip through until integration
  or manual testing.
- The strongest boundary/security guarantees are well tested, but error paths and transactional
  flows are less protected.

## Proposed changes

1. Add unit tests for uncovered pure helpers and MCP tools, starting with:
   - `list-event-types` catalogue output/shape;
   - CLI tool helpers used by commands (rates/quote/position/pow flows);
   - env parsing/find-by/cache helpers;
   - MCP error mapping (`mcp-errors.ts`) and cursor invalid-input paths.
2. Expand command-level tests with mocked providers/contracts where feasible to exercise
   broadcast decision paths (approve vs no-approve, PoW vs direct call, revert handling) without
   needing a live chain.
3. Once CI runs `anvil` (issue 01), ensure integration tests cover key flows end-to-end and are
   explicitly reported, not skipped.
4. Add coverage reporting as an informational CI artifact (optional, to guide future tests).

## Acceptance criteria

- Untested modules with meaningful logic have direct tests (at minimum `list-event-types.ts` and
  key CLI tool helpers).
- Broadcast orchestration has deterministic mocked-provider tests for success, revert, and
  approval-needed cases.
- CI reports integration test execution distinct from unit tests.
- New tests pass under existing `npm test` scripts and `deno test` CI command.

## Tests

- Add co-located `*.test.ts` files following existing conventions.
- Use existing MCP fixture/provider fakes and command test patterns to avoid network dependence.
- Verify tests do not rely on global `Deno.env` leak or memoized registry state (cross-reference
  issue 03).

## Notes / risks

Prefer high-value behavior tests over chasing 100% line coverage. Keep unit tests fast and
deterministic; place chain-dependent scenarios in integration tests gated by issue 01's CI fix.
