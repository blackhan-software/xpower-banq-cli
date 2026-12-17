# 02 — Single source of truth for commands, listings, help, and completions

Priority: **md**

## Problem

Command metadata is duplicated across several hand-maintained surfaces:

- `banq-cli/cli-router.ts` defines the actual command map (including `pass`/`pa` and
  `track-position`/`tp`).
- `banq-cli/cli-main.ts` hardcodes the output of `--list-commands`, which currently omits
  `track-position`/`tp` and `pass`/`pa`.
- `banq-cli/cli-help.ts` (~1241 lines) contains handcrafted help and many conditional
  per-command checks.
- `banq-completion.bash` derives some data from `--list-commands`/`--list-options`, so drift in
  the hardcoded listing propagates to completion.
- Command implementations each maintain their own `list_options` calls.

## Impact

- Users cannot discover commands via `--list-commands`/completion.
- Help and completion can disagree with the router and command behavior.
- Every new command or alias requires editing multiple files with no machine check.

## Proposed changes

1. Create one declarative command registry (or enrich the router entries) holding:
   canonical name, aliases, summary, hidden flag, and help loader/metadata.
2. Generate `--list-commands` (and available alias listings) from that registry.
3. Derive help dispatch and command summaries from the same metadata where practical; split
   `cli-help.ts` into smaller sections and remove repeated per-command conditionals.
4. Add tests asserting:
   - every router command/alias is represented according to its visibility policy;
   - `--list-commands` includes all public commands (and excludes hidden ones intentionally);
   - every command has help and completion behavior.
5. Decide explicitly whether `pass` is public or hidden, and document `track-position` and
   `cap-limit` in README/help.

## Acceptance criteria

- Adding a command in one registry location updates router, `--list-commands`, help lookup, and
  test expectations without editing `cli-main.ts` lists.
- `banq --list-commands` includes public `track-position`/`tp`; hidden command behavior is
  covered by a test.
- Formatting/lint/typecheck pass.

## Tests

- Extend `banq-cli/cli-router.test.ts` and add CLI arg/listing tests.
- Add a consistency test over router entries and `--list-commands` output.
- Verify shell completion listing output in a test if feasible.

## Notes / risks

Keep lazy dynamic imports for command modules. Avoid importing every command module just to
build metadata; metadata should be declarative and lightweight.
