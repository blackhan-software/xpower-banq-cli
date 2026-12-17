# 09 — Consolidate duplicated validation, contract helpers, and rate-scan logic

Priority: **md**

## Problem

Validation and protocol knowledge are repeated across layers:

- Address/input validation exists in `cfg/load.ts`, `banq-mcp-cmd/tool/schema.ts`, handler-level
  checks (`get-events.ts`), and CLI `arg/*` parsers.
- MCP `get_events` duplicates schema-like checks.
- Some CLI commands construct `ethers.Contract` instances directly with `pool_abi`/ABIs while
  shared factories exist in `contract/read/contracts.ts` (`pool_contract`, token/oracle/vault
  factories, version shims).
- `banq-cli-cmd/tool/utils.ts` contains a historical vault/rate scanning path (including
  `hist_size` default around 500k), while MCP uses the shorter `vault.util()` path (noted in
  `AGENTS.md`).

## Impact

- Rules can diverge between CLI, MCP, and config validation.
- Protocol/ABI handling is harder to audit and update across versions.
- Different rate-history implementations may yield different performance/cost or results between
  CLI and MCP.

## Proposed changes

1. Keep truly stack-specific validators (CLI arg parser, MCP zod schemas, config YAML loader)
   but share core constants/regexes/builders where practical (for example address regex,
   run-version list, pool-name pattern) in a neutral module.
2. Migrate CLI commands to use `contract/read/contracts.ts` factories and version shims instead
   of ad-hoc contract construction where behavior is identical.
3. Document the CLI rate-history scan as deliberate if needed; otherwise unify it onto shared
   contract/read helpers, or extract the difference into an explicit CLI-only helper with a
   comment/tests.
4. Avoid placing protocol logic in generic CLI `tool/` files; move reusable read logic into
   `contract/read/` and keep CLI-only formatting in `banq-cli-cmd/tool/`.

## Acceptance criteria

- No conflicting definitions of allowed runs/pool/address formats across layers.
- New CLI read paths use shared contract factories/shims.
- Rate scan differences are either removed or explicitly documented and tested.
- Boundary tests continue to pass.

## Tests

- Add/refactor tests around shared validators and contract factory version shims.
- Add characterization tests if changing CLI rate-scan behavior.

## Notes / risks

Do not over-abstract: CLI and MCP have different validation error formats (ArgumentError vs
McpError). Share the raw predicates/constants and keep error wrapping local. Be careful with
historical `utils.ts` rate behavior; preserve compatibility unless confirmed safe to change.
