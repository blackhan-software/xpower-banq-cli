# 00 — CLI failure exit status and JSON output validity

Priority: **hi**

## Problem

Reverts and failed broadcast calls are returned as ordinary `Result` strings instead of
failures, so the process still exits with code `0`. At the same time, the `--json` output
path assembles JSON by string concatenation and embeds arbitrary string results raw.

Relevant locations:

- `banq-cli-cmd/tool/call.ts` (`isCallException` returns `[e.reason]` as a normal result)
- `banq-cli-cmd/tool/approve.ts` (returns revert reason string to command)
- `banq-cli-cmd/**` handlers using `isCallException` and returning `[[...], [e.reason]]`
- `banq-cli/cli-main.ts`:
  - `console_log()` / `json()` / `text()` formatting (`json()` builds `[...]` manually)
  - error handling only exits non-zero for `ArgumentError`

## Impact

- Automation and scripts cannot reliably tell success from an on-chain revert using exit codes.
- `--json` can output invalid JSON when a result is an arbitrary string (for example a revert
  reason containing quotes, newlines, or plain text).
- Failed and rejected operations can look equivalent to other `[!!]`/`["!!"]` outcomes.

## Proposed changes

1. Introduce an explicit failure representation in the command result contract
   (for example a discriminated result `{ ok: true, value } | { ok: false, reason }`, or a
   dedicated error result type), or track failure separately from `Result`.
2. Ensure the CLI entry point exits non-zero when any broadcast/action result is an error.
   Keep dry-run (`false`) distinguishable from an error if that is intentional.
3. Replace hand-built `--json` serialization with `JSON.stringify` over structured data.
   Decide and document the exact JSON envelope shape (result values, booleans, errors).
4. Normalize revert-reason extraction with fallbacks such as `e.reason ?? e.shortMessage`
   where a reason may be `null`/`undefined`.
5. Add a stable, documented human-readable failure format.

## Acceptance criteria

- A simulated revert during a broadcast command exits with a non-zero exit code.
- `--json` output parses with `JSON.parse` for success, dry-run, argument errors, and reverts,
  including reasons containing quotes/newlines.
- Existing exit code `1`/`2` behavior for `ArgumentError` and invalid network/config remains intact.
- Help/README document exit codes and the JSON envelope.

## Tests

- Unit tests for result formatting (`json()`/`text()`) with booleans, strings with special
  characters, and `null`.
- Command/unit test simulating an `isCallException` and asserting failure status and output.
- Failure tests under `test/failure/` if the harness supports process-level exit verification.

## Notes / risks

Changing the result shape touches every command and formatter, so migrate with a shared helper
and update CLI tests alongside it. Avoid leaking stack traces for expected RPC/revert errors.
