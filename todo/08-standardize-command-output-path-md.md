# 08 — Standardize command output through the CLI result pipeline

Priority: **md**

## Problem

Most commands return `[Argument[], Result[]]` tuples handled by `cli-main.ts` formatting, but
some commands write directly to stdout with `console.log`:

- `banq-cli-cmd/track-position.ts`
- `banq-cli-cmd/reindex-tokens.ts`
- `banq-cli-cmd/retwap-oracle.ts`
- `banq-cli-cmd/xpow-mine.ts`
- `banq-cli-cmd/xpow-mint.ts`

## Impact

- Inconsistent output behavior for streaming vs one-shot commands.
- `--json` formatting and human-readable formatting are bypassed, making scriptability
  unpredictable.
- Output responsibility and error handling are split across command code and the CLI entry point.

## Proposed changes

1. Define an explicit output model for streaming commands (for example a yielded NDJSON/result
   stream from the async command generator, or approved lower-level writer helper with documented
   `--json` semantics).
2. Route non-streaming output through `CommandResult` rather than direct `console.log`.
3. For commands that must stream (mining/minting/watching), document that their stdout is a
   line-delimited protocol and ensure `--json`/`-P` interactions are tested and intentional.
4. Centralize formatting/printing so command modules do not depend on console formatting details.

## Acceptance criteria

- Each command has documented stdout semantics consistent with its purpose.
- Non-streaming commands no longer call `console.log` directly.
- `--json` behavior is predictable and covered by tests for representative commands.
- Spinner/progress remains on stderr and never corrupts stdout streams.

## Tests

- Add output-contract tests for streaming commands (at least ensure stdout stays XML/JSON/line
  protocol clean when requested).
- Update existing command tests to assert via returned results where applicable.

## Notes / risks

Mining/minting pipes (`xpow-mine | xpow-mint`) rely on a strict stdout format; preserve it and
avoid accidentally wrapping it in human formatting. Do not change unrelated command behavior.
