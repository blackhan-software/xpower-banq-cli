# 11 — Clean up minor code smells and fragile error fallbacks

Priority: **lo**

## Problem

Several small maintainability/correctness issues exist:

1. `wallet/index.ts` mutates the caller's options object when `with_pk` is true and no key is
   present (`options.private_key = key.privateKey`).
2. `banq-cli-cmd/health-of-user.ts` uses a non-null assertion on `signer.provider!` (and similar
   patterns may exist elsewhere), obscuring failure handling.
3. Several `isCallException` handlers return only `e.reason` without fallback (for example
   `banq-cli-cmd/tool/call.ts`, `approve.ts`, `health-of-user.ts`, `rates-of-token.ts`,
   `reindex-tokens.ts`, `retwap-oracle.ts`), while others use `e.reason ?? e.shortMessage`.
   When `reason` is `null`/`undefined`, output becomes ambiguous (`[!!]`/empty).
4. `discover()`/discovery internals parse environment-derived maps with regexes and string
   slicing; worth keeping explicit helpers around repeated patterns when touched.

## Impact

- Caller-visible mutation makes wallet setup harder to reason about and test.
- Non-null assertions can turn a missing provider into a runtime error later instead of a clear
  diagnostic.
- Inconsistent revert reason extraction produces poorer user/script error messages.

## Proposed changes

1. Make `wallet()` return a new options/derived object or generate keys without mutating
   inputs; add a test asserting the input object is unchanged.
2. Replace non-null assertions with explicit checks/throws or narrow types via helper functions.
3. Centralize revert-reason extraction (for example a helper `revert_reason_of(e)` using
   `e.reason ?? e.shortMessage ?? ...`) and use it consistently; integrate with issue 00 error
   representation.
4. When touching discovery code, extract small pure helpers for env-key parsing and add focused
   tests.

## Acceptance criteria

- Calling the wallet helper does not mutate passed options.
- No new non-null assertions added; existing obvious ones replaced with clear errors/guards.
- All revert handling uses one helper with a deterministic non-empty fallback message.
- Existing tests continue passing, with added coverage for null/empty reasons.

## Tests

- Wallet unit test verifying options immutability.
- Unit tests for the revert-reason helper with `null`, undefined `reason`, and `shortMessage`.
- Update existing command tests if expected error strings change.

## Notes / risks

Coordinate the error helper with the exit-status/JSON output work in issue 00 to avoid
conflicting result representations.
