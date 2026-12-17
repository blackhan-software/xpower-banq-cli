# 01 — CI skips integration tests when `anvil` is unavailable

Priority: **hi**

## Problem

All integration tests under `test/integration/` are guarded with
`ignore: !ANVIL_AVAILABLE`. `test/anvil.ts` sets `ANVIL_AVAILABLE` by checking whether `anvil`
is on `$PATH`. None of the CI workflows install `anvil`.

Relevant locations:

- `test/anvil.ts`
- `test/integration/*.test.ts` (borrow/settle, health, liquidate, oracle, rates, supply/redeem)
- `.github/workflows/ci-main.yml`
- `.github/workflows/ci-next.yml`
- `.github/workflows/gh-release.yml`

## Impact

- CI reports green while all real on-chain flow tests are silently skipped.
- Broadcast paths (approve + supply, redeem, borrow, settle, liquidate, oracle refresh/retwap,
  rate scans) are not gated before release.
- Regressions in ethers interactions, contract ABIs, or transaction sequencing can merge
  undetected.

## Proposed changes

1. Install Foundry/`anvil` in CI (for example via `foundry-rs/foundry-toolchain` or an explicit
   versioned install) before running tests.
2. Run the integration tests explicitly in CI and fail if they are skipped. Options:
   - add a dedicated `test:integration` script/job; or
   - assert `ANVIL_AVAILABLE` is true in CI (for example an env flag that causes a hard failure).
3. Pin the `anvil`/Foundry version for reproducibility.
4. Ensure the release workflow runs the same integration gate, or document why it only runs
   unit tests.
5. Consider caching the Foundry toolchain install in workflow steps.

## Acceptance criteria

- CI runs `test/integration/*` with `ANVIL_AVAILABLE === true`.
- A missing or broken `anvil` causes a CI failure rather than silent skips (at least on the
  main CI job).
- Local `npm run test:all` behavior remains documented and unchanged for contributors without
  `anvil`.

## Tests

- Add a small CI check or test that verifies the expected integration tests execute and are
  not ignored.
- Validate locally by running the integration suite with `anvil` installed.

## Notes / risks

Forking/mocking Avalanche state with `anvil` may require network access or fixtures; confirm
the existing harness does not depend on external RPC in CI. If it does, use a deterministic
local fixture or pinned fork endpoint with documented secrets/failure handling.
