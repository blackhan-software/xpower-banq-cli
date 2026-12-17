# 00 — `used_supply` under-reports supplied assets when borrows exist

**Priority:** hi  
**Status:** observed on Avalanche mainnet (`43114`), run `v11c`, 2026-12-17  
**Area:** `contract/read/market.ts`, `banq-mcp-cmd/tool/market.ts`, `banq-mcp-cmd/get-caps.ts`

## Problem

`used_supply` returned by `get_pool`, `get_rates`, and `get_caps` is populated from the vault's `totalAssets()`, which for the observed P000 XPOW market is only the idle/cash portion of supplied assets. The reported `utilization` is calculated from the full supplied amount, so the fields disagree internally.

This makes `used_supply` wrong whenever a market has outstanding borrows. It also makes `get_caps.headroom_supply` too large for any market with both a finite supply cap and outstanding borrows.

## Observed evidence

At P000 / XPOW, around block `103394431`:

| Field | Value |
|---|---:|
| `get_pool.used_supply` | `107.64m XPOW` |
| `get_pool.used_borrow` | `200.02m XPOW` |
| `get_pool.utilization` | `0.650671373980914022` |
| `get_holders.total_supply` | `307.41m XPOW` |
| `used_borrow / get_holders.total_supply` | `0.650671373980914022` (exact match to reported utilization) |
| `used_borrow / used_supply` | `1.85817…` (cannot be the utilization basis) |

Other observations:

- `get_pool.used_supply` equals `get_vault.vault.total_assets` for P000 XPOW.
- `get_holders` reports 307.41m XPOW supply positions in total, composed of the wrapper position and ordinary supply positions.
- P000 APOW has no borrows, so `used_supply` happens to match `get_holders.total_supply` within block timing; the bug is hidden there.
- XPOW has an unlimited supply cap, so the incorrect headroom is currently hidden. A finite supply cap with any borrow would expose incorrect remaining room.
- `get_caps`, `get_rates`, and `get_pool` all use the same `read_token_market` path and consequently share the incorrect field.

## Expected behavior

- `used_supply` must represent total supplied assets for the market, not only idle vault assets.
- In the same snapshot/basis, utilization must equal `used_borrow / used_supply` (or another explicitly documented formula, but the denominator must be the total supplied amount used by the protocol).
- `get_caps.headroom_supply` must be `cap_supply - used_supply` using total supplied assets.
- If `get_vault.vault.total_assets` is intentionally idle assets or a different accounting metric, that semantic must be explicit; do not reuse it for market supply usage.

## Likely root cause

`contract/read/market.ts` currently does:

```ts
const [..., assets, borrowed] = await Promise.all([
  ...
  V.totalAssets() as Promise<bigint>,
  B.totalSupply() as Promise<bigint>,
]);
...
used_supply: BigInt(assets),
used_borrow: BigInt(borrowed),
utilization: BigInt(util),
```

`V.totalAssets()` is being mapped to `used_supply`, while `V.util()` and the holder side reflect total supplied positions. The supply position contract (`S`, already instantiated via `position_contract`) is the likely source of total supplied position units; confirm whether `S.totalSupply()` or a dedicated pool/vault accounting method is the protocol's canonical supply metric.

## Requirements

1. Determine the canonical on-chain definition of total supplied assets for a market, using the protocol contracts and existing read helpers. Verify against `get_holders`/utilization semantics.
2. Change `read_token_market` so `used_supply` is sourced from the canonical total-supply value, not `V.totalAssets()`, unless the protocol explicitly defines `used_supply` as idle assets (in which case rename/document the field and fix all dependent calculations).
3. Audit every consumer of `used_supply`: `get_pool`, `get_rates`, `get_caps` headroom, tests, and any CLI/shared helpers.
4. Update unit fixtures so the test vault has `totalAssets != totalSupply` for a borrowed market and assert the exact expected `used_supply`, utilization, and cap headroom. The current fixture happens not to expose the mismatch.
5. Keep `get_vault` semantics coherent: explicitly document whether `vault.total_assets` is idle or total assets and test the chosen definition.

## Acceptance criteria

- [ ] For a market with `used_borrow > 0`, `used_supply` is greater than or equal to `used_borrow` and matches the total supplied position basis returned by `get_holders`.
- [ ] On the P000 XPOW example, `used_borrow / used_supply` matches the reported utilization (within documented rounding), and `used_supply` is near `307.41m XPOW`, not `107.64m`.
- [ ] A fixture with finite supply cap and outstanding borrows reports `headroom_supply = cap_supply - used_supply` using the corrected total supply.
- [ ] `get_pool`, `get_rates`, and `get_caps` return consistent `used_supply` for the same block/basis.
- [ ] Existing rate/utilization tests continue to pass, or are updated with an explicit explanation if the protocol formula differs.

## Test plan

- Add/update a test in `contract/read/read.test.ts` with separate values for vault idle assets, supply-position total supply, borrow position total supply, and utilization. Assert `used_supply` equals the supply-position total, not the idle vault value.
- Update `banq-mcp-cmd/get-pool.test.ts`, `get-rates.test.ts`, and `get-caps.test.ts` fixtures to include a borrowed market and explicit expected headroom.
- Add a regression case that would fail with the old `V.totalAssets()` mapping (e.g., vault total assets `1000`, supply position total supply `3000`, borrow `2000`, utilization `2/3`).
- Run `npm test` and `deno check` per repository guidance.

## Out of scope

- Protocol contract changes; this is a read-model/tool correctness fix.
- Redesigning `get_vault` fields beyond clarifying/testing their semantics.
