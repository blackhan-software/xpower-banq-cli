# 07 — Harden private-key input handling on the CLI

Priority: **md**

## Problem

The CLI accepts `--private-key` / `-k` (and lists it in shell completion's `BROADCAST` option
set), while README explicitly warns never to pass a private key as a CLI argument because it is
visible via process listings and shell history.

Relevant locations:

- `arg/opt-private-key.ts`
- `banq-cli/cli-args.ts` (option definition and `k` alias)
- `banq-cli-cmd/tool/completions.ts` (`BROADCAST` list includes `--private-key`, `-k`)
- `README.md` security note

## Impact

- Users following completion discover an unsafe input method that encourages key exposure.
- Keys passed on the command line can leak via `ps`, shell history, CI logs, or crash reports.
- Config/YAML/env already provide safer ways to supply signer material.

## Proposed changes

1. Decide on policy:
   - preferred: remove `--private-key`/`-k` from CLI entirely (breaking change; add migration
     note) and rely on `PRIVATE_KEY` env or config; or
   - deprecate: keep flag but print a warning to stderr and exclude it from completion/help.
2. Stop advertising `--private-key`/`-k` in shell completion `BROADCAST` options.
3. Ensure help/README consistently document env-based or Ledger usage.
4. If the flag remains, consider rejecting it when not explicitly acknowledged or logging a
   warning without printing the value.

## Acceptance criteria

- Completion no longer suggests `--private-key`/`-k`.
- Help/README clearly state the supported safe key provisioning methods.
- If deprecated/removed, behavior and error/warning messages are covered by tests.
- Existing env/config/Ledger signer flows remain unchanged.

## Tests

- CLI args/options tests for removed/deprecated flag behavior.
- Completion output/marking test if completion options are unit-tested.

## Notes / risks

Removing the flag may break scripting users. If backward compatibility is required, deprecate
with a warning first and document removal in a future major release.
