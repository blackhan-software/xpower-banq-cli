# 06 — Fix version metadata and README documentation drift

Priority: **lo**

## Problem

- `package.json` version is `1.1.0`, while `deno.json` still declares version `1.0.0`.
  Both CLI and MCP import `package.json` for `--version`.
- `README.md` contains `deno run install` in the build instructions, which is not the intended
  install command (`deno install`).
- README CI badge points at `xpower-banq-banq-cli` (likely typo; repository is
  `xpower-banq-cli`).
- README does not document `track-position`, `cap-limit`, or `pass`, even though they exist.

## Impact

- Confusing version information for contributors/tooling that reads `deno.json`.
- Copy-pasted build instructions fail.
- Broken badge and undocumented commands reduce discoverability and trust.

## Proposed changes

1. Choose one version source of truth (likely `package.json`) or keep `deno.json` version in
   sync through a release script/test.
2. Fix README build command and badge URL.
3. Add concise documentation for `track-position`, `cap-limit`, and clarify `pass` visibility
   (document if public or mark clearly as internal/pipe helper).
4. Add a check (test or release script) that fails when version fields diverge, if both remain.

## Acceptance criteria

- `package.json` and `deno.json` versions match (or `deno.json` no longer carries a conflicting
  version).
- README instructions work as written.
- All public CLI commands are represented in README/help.
- Badge links resolve to the correct repository.

## Tests

- Add a small consistency test comparing editable version sources if practical.
- Manually verify README commands/links.

## Notes / risks

Low risk; coordinate with any release workflow that bumps versions. If release automation uses
one file, update that automation or the consistency test accordingly.
