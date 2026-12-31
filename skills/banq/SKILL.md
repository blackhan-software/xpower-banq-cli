---
name: banq
description: "Analyze XPower Banq / XPOW / APOW activity, pools, positions, holders, health, vaults, oracles, governance, and caps. Defaults to the current v12a run and accepts arguments for run versions and pools (for example v12a, P000, 1st pool, pool #0, or APOW:XPOW). Use whenever a question concerns XPower Banq, Banq pools, XPOW/APOW lending, or protocol activity."
metadata:
  opencode/slash: "true"
---

# XPower Banq

Use the `banq` MCP server as the primary source. Do not start from Routescan, raw RPC logs, or web search. If the banq tools are not directly visible (Code Mode), run `search({query: "banq"})` first and call the returned `tools.banq.*` tools.

## Arguments and defaults

Parse the invocation arguments case-insensitively and in any order. The default is **only the current `v12a` run across all of its pools**. Never scan `v11b` or `v11c` unless the user explicitly requests them or `all`.

### Optional sub-command

An optional leading sub-command verb is allowed and does not change the meaning of the report. Strip one leading token if it is one of `show`, `info`, `status`, `report`, `overview`, or `check` (case-insensitive); parse the remaining arguments normally. The sub-command is never required: `@banq show 1st pool` is equivalent to `@banq 1st pool`.

### Run selectors

- `v12a` — current run; this is the default.
- `v11b`, `v11c` — legacy runs; opt-in only.
- `all` — all three runs.
- If multiple run selectors are supplied, treat them as a union.
- Do not include legacy runs, legacy token addresses, or legacy state in a default `v12a` report.

Known deployment anchors, used only as the lower bound for a full-history event scan (still verify via MCP):

| Run | Deployment block | Deployment time (UTC) |
|---|---:|---|
| v12a | 104,124,235 | 2026-12-26 08:11:12 |
| v11c | 100,573,327 | 2026-11-17 15:14 UTC |
| v11b | 97,031,099 | 2026-10-08 11:15:25 |

### Pool selectors

Resolve pool selectors against `list_pools` for the selected run; do not hardcode token addresses or pool order.

- **Pool ID:** `P000`–`P006`, case-insensitive (also accept short forms such as `P0` → `P000` when unambiguous).
- **Zero-based pool number:** `pool 0`, `pool #0` → `P000`; `pool 1`, `pool #1` → `P001`; and so on. The number after `pool` or `pool #` is the zero-based pool index.
- **Ordinal:** `first pool` / `1st pool` → `P000`; `second pool` / `2nd pool` → `P001`; `third pool` / `3rd pool` → `P002`; and so on. Ordinal `N` maps to zero-based pool index `N-1` (equivalently `P{N-1}` padded to three digits).
- **Token pair:** `APOW:XPOW`, `apow:xpow`, `XPOW/APOW`, `XPOW-APOW` — case-insensitive, token-order-insensitive exact match of the pool's two configured tokens. Normalize common aliases (`WAVAX` → `AVAX`, `USDt` → `USDT`) and match against the selected run's symbols.
- **Token-only selector:** a single symbol such as `APOW`, `XPOW`, or `AVAX` selects all pools in the selected run that contain that token (an intentional multi-pool union).
- **Multiple pool selectors:** repeated selectors or comma-separated selectors form a union.
- **Unknown or ambiguous selector:** stop before any expensive event scan and print the valid choices; do not guess. A matched configured pool with zero activity is still a valid result: report zero activity after completing the scan.

Examples:

- `@banq` → `v12a`, all pools.
- `@banq v11b` → `v11b`, all pools.
- `@banq P000` → `v12a`, `P000`.
- `@banq 1st pool` or `@banq pool #0` → `v12a`, `P000`.
- `@banq show 1st pool` or `@banq status 1st pool` → `v12a`, `P000`.
- `@banq v12a 2nd pool` or `@banq v12a pool 1` → `v12a`, `P001`.
- `@banq show v12a 2nd pool` → `v12a`, `P001`.
- `@banq APOW:XPOW` or `@banq apow:xpow` → `v12a`, `P000` (via `list_pools`, not hardcoded).
- `@banq all APOW:AVAX` → all runs, the `APOW:AVAX` pool in each run.

## Workflow

1. **Resolve scope first.** Parse run and pool selectors, then call `list_pools` for the selected run(s). Resolve pool IDs, ordinals, pool numbers, pairs, and tokens. Echo the resolved scope in the report, e.g. `run=v12a, pool=2nd pool → P001 (APOW:AVAX)`. Call `list_event_types` when event semantics are needed. Do not call legacy-run tools for a default `v12a` request.
2. **Resolve protocol objects.** Call `get_pool_config` for the selected pool(s) to get tokens, vaults, wrappers, oracles, weights, and caps. Use `list_roles` only when permissions or governance matter (and flag partial role snapshots).
3. **Pull event history.** Use `get_events` filtered by the selected run(s) and pool(s), from the run deployment bound (or the user's requested time/block range) to the snapshot time. Follow `next_cursor` until the scan is complete (no cursor and `scan.complete` true). Never treat an empty or budget-limited page as proof of no activity; record `scan.complete`, `stopped_by`, scanned block range, and decode failures. For a default request, filter to `v12a` and selected pools; do not fetch all runs to “check”.
4. **Read current state for the selected scope only.** Use the MCP snapshot tools rather than re-deriving state:
   - `get_pool`, `get_rates`, `get_caps` — market, utilisation, caps and headroom for selected pools/tokens.
   - `get_holders` — top suppliers/borrowers for selected pool tokens, including wrapped shares when relevant.
   - `get_position`, `get_health` — balances, locks, and health by user for selected pools.
   - `get_vault`, `get_oracle` — vault/POL/wrapper accounting, quotes and freshness for selected pools/tokens.
   - `get_pow_difficulty` — PoW thresholds when relevant.
5. **Check freshness.** Compare the latest MCP event/anchored block with the current chain head or a fresh anchor before saying “no recent activity” or naming the last transaction. Report the as-of block/time.
6. **Cross-check only as needed.** Use RPC/Routescan/web as secondary verification (for example market prices or an independent transaction check). Label external prices and sources; do not mix them silently with protocol amounts.
7. **Report clearly for the resolved scope.** Follow the Presentation section below. Include:
   - resolved run(s), unresolved/resolved pool selector(s), and as-of block/time;
   - core action counts by day/pool and active wallets within the selected scope;
   - current supplied/borrowed amounts, TVL, concentration and any locks/liquidations for the selected scope (state that pool-scoped TVL is pool-only);
   - MCP tools used, external sources used, and any partial/incomplete coverage.

## Presentation

For all `@banq [show|info|status|report|overview|check] ...` reports, prefer a compact,
tabulated layout over long prose:

- Use Markdown tables for scope/snapshots, activity counts by day/pool, token state,
  caps/usage/utilization/rates, holders/concentration, vaults/POL, and oracle freshness.
- Use short prose only for scope resolution, key findings, freshness, and coverage limits.
- Always label table units and tokens in the cell, e.g. `356.64K APOW`,
  `101.00M XPOW`, `$2.09M`.
- Format large amounts compactly using `K`, `M`, `B`, `T` (thousand, million, billion,
  trillion) with up to two decimals, trimming trailing zeros:
  `1.24M`, `2.09M`, `356.64K`, `4.1B`, `1.2T`, `48.51`, `0`.
- Keep exact/raw values available when precision matters (recent core operations, cap
  headroom, dust amounts, vault accounting): show the compact value in the table and the
  exact value in a footnote or short exact-value line when needed.
- Preserve meaningful zeros and thresholds exactly (`borrow cap 0`, `headroom 0`); never
  abbreviate them into non-zero or omit them.
- Show percentages with at most two decimals (`89.11%`, `96.91%`); show oracle spread in
  bps.
- Truncate addresses in tables (`0x6a62…1cB4`) and list full addresses separately.
- Do not duplicate entire tables as prose bullets; add only a short takeaway line under
  each table.

Example layout:

| Pool | Tokens | Supply | Borrowed | Util. | TVL |
|---|---|---:|---:|---:|---:|
| P000 | APOW:XPOW | 356.64K APOW / 101.00M XPOW | 89.9998M XPOW | 89.11% | $2.09M |

## Pitfalls

- Third-party indexers can lag behind the chain head.
- Incomplete `get_events` pages are not absence of activity.
- Do not hand-decode events when the banq MCP server already returns decoded, versioned data.
- Keep emitted `amounts` semantics straight when combining pool, vault, and wrapper events.
- Legacy runs use different token contract addresses and pool sets; resolve objects per run via `list_pools`.
- Distinguish zero-based `pool 1` (`P001`) from ordinal `1st pool` (`P000`).
