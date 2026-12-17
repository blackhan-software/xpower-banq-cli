# 05 — Decompose complexity hotspots

Priority: **md**

## Problem

Several modules concentrate a disproportionate amount of logic and branching:

- `banq-cli/cli-help.ts` (~1241 LOC) — hand-written help output with many conditional command
  branches.
- `banq-mcp/mcp-events.ts` (~999 LOC) — event source, range resolution, contract discovery, and
  caching.
- `banq-mcp/mcp-holders-index.ts` (~912 LOC) — background holder log indexer.
- `banq-mcp-cmd/get-oracle.ts` (~616 LOC).
- `contract/events/event-scan.ts` (~602 LOC).
- `banq-mcp-cmd/get-holders.ts` (~593 LOC).

## Impact

- High cognitive load makes changes risky and review difficult.
- Large files often mix pure logic, I/O, formatting, and state, which complicates targeted
  testing and reuse.
- Help drift/typos are more likely when output is embedded in a huge procedural file.

## Proposed changes

1. **Help (`cli-help.ts`)**: move command/option/example data into declarative tables (possibly
   the same command registry from issue 02); keep only thin rendering functions.
2. **Events (`mcp-events.ts`, `event-scan.ts`)**: split into cohesive modules such as contract
   discovery/caching, range/timestamp resolution, chunk scanning/tuning, and event
   decoding/grouping, preserving current public interfaces.
3. **Holder index (`mcp-holders-index.ts`)**: separate target discovery, scan state machine,
   snapshot publication, and timer/lifecycle management; keep pure state transitions testable.
4. **Oracle/holders tools**: extract formatting/aggregation helpers into `banq-mcp-cmd/tool/`
   modules and add focused tests.
5. Avoid behavior changes; refactor in small steps with existing tests passing after each step.

## Acceptance criteria

- Each extracted module has a single clear responsibility and a documented interface.
- No behavior/output changes in CLI help, MCP tool responses, or event/holder snapshots.
- Existing tests pass; add tests for extracted pure helpers where coverage is thin.
- Significant reduction in the largest file sizes; no new file becomes an equally large
  catch-all.

## Tests

- Run existing unit/MCP/event tests after each extraction.
- Add characterization tests for outer behavior before splitting risky logic (help strings,
  event range/error responses, holder snapshot status transitions).

## Notes / risks

Prioritize help and event scanning first because they have clear seams and benefit most from
declarative/pure decomposition. Avoid a big-bang rewrite and preserve stdout/stderr purity in
MCP modules.
