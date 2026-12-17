# 12 — Reduce Node modules/postinstall toolchain fragility

Priority: **lo**

## Problem

Although the project is Deno-driven, it depends on:

- `node_modules/` generated via `deno install --node-modules-dir=auto` / `npm install`,
- a Python script `npm/postinstall.py` that modifies `@ledgerhq/*` `package.json` files to strip
  the `"import"` condition because Deno cannot resolve their extensionless relative ESM imports,
- shell completion setup in `npm/postinstall.sh`.

Relevant locations:

- `package.json` (`prepare`, dependencies, scripts)
- `npm/postinstall.py`, `npm/postinstall.sh`
- `AGENTS.md` and CI workflows calling the postinstall step directly

## Impact

- New contributors/CI images can fail on Ledger imports if install/postinstall steps are missed.
- Fragile dependence on third-party package layout and Python being available.
- Coupling between npm scripts, Deno package resolution, and native modules (`node-hid`, `usb`,
  `keccak`) complicates build/reproducibility.

## Proposed changes

1. Keep the postinstall fix but document/centralize it into one cross-platform script invoked by
   both npm and Deno-oriented setup paths where possible.
2. Add a preflight check or clearer error when Ledger packages are unpatched, with actionable
   remediation in the message.
3. Track/limit dependency updates for `@ledgerhq/*` and verify native modules still install
   under CI pinning.
4. Consider isolating Ledger hardware support behind a dynamic import so non-Ledger CLI/MCP
   usage/tests do not require the patched packages when not signing.
5. Evaluate whether a newer Deno/ledger package combination removes the need for the patch in
   the future; keep the script until then.

## Acceptance criteria

- Setup/install failure modes produce clear, actionable diagnostics.
- CI and local developer flows remain reproducible and documented.
- Optional improvement: read-only MCP and non-Ledger commands do not load Ledger modules.

## Tests

- CI already exercises install + postinstall; add a check/assertion that the patched package is
  usable or that a clear error is emitted if missing.
- If dynamic Ledger loading is implemented, add a test that MCP/read paths do not import Ledger
  modules.

## Notes / risks

Do not remove the postinstall workaround without verifying Deno resolution succeeds with the
current locked package versions. Changes to hardware-wallet import behavior should be tested
carefully on supported platforms.
