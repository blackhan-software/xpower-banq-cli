# AGENTS.md

Deno v2 CLI for lending/borrowing XPOW and APOW on Avalanche C-Chain (ethers.js v6).

## Commands

```sh
npm install                  # triggers `prepare` (`deno install --node-modules-dir=auto` + `npm/postinstall.sh`); node_modules/ is required for npm: specifier deps + Ledger native modules
npm run banq -- [args]       # run CLI (default mainnet; --testnet for Fuji)
npm test                     # banq-cli/ + banq-cli-cmd/ + banq-idx/ + banq-idx-cmd/ + banq-mcp/ + banq-mcp-cmd/ + test/mcp + cfg/ tests (no anvil needed)
npm run test:all             # ALL tests including test/ integration (needs anvil on $PATH)
npm run test:cli             # banq-cli/ only
npm run test:cmd             # banq-cli-cmd/ only
npm run test:idx             # banq-idx/ + banq-idx-cmd/ only
npm run test:mcp             # co-located banq-mcp/ + banq-mcp-cmd/ + test/mcp + cfg/ tests
npm run lint                 # deno lint
deno check                   # typecheck (CI-enforced, NOT in any npm script)
deno fmt                     # format (excludes *.md); CI runs `deno fmt --check`
deno task config-testnet     # generate .env (base + local); config-mainnet; config = both
deno task clean              # rm -rf dist

# Single test file (generate config first, then --env):
deno run -A cfg/generate.ts --network=testnet && deno test -A --env=.env/banq.testnet.env banq-cli-cmd/supply-tokens.test.ts
```

**Build**: use `npm install` and `deno task build-banq-cli` (or `deno task build-banq-cli-{os}-{arch}`). All three binaries (`banq`, `banq-mcp`, `banq-idx`) are built separately, embed both base YAML configs, and select the network at runtime (default mainnet; `--mainnet`/`--testnet`/`--network` with surface-specific env fallbacks). See `ARCHITECTURE.md` for the full layer/binary map.

CI gate order (`.github/workflows/ci-main.yml`): `deno fmt --check` → `deno install --node-modules-dir=auto --allow-scripts=...` → `python3 npm/postinstall.py node_modules/@ledgerhq` → `deno check` → `deno lint` → generate config (`--no-local`) → `deno task build-banq-mcp-linux-x86_64` → `deno task build-banq-idx-linux-x86_64` → `deno test -A --env=.env/banq.testnet.env`. Run `deno check` and `deno fmt` before finishing — `npm run lint`/`npm test` alone won't catch type or format failures that break CI.

**`npm/postinstall.py` is required** (verify with `npm run check:ledger` / `deno run -A npm/check-ledger.ts`): `@ledgerhq/*` packages export ESM with extensionless relative imports (`"./errors"`). Deno requires `.js` extensions, so the script strips the `"import"` condition from their `package.json`, routing to the CJS entry. Without `node_modules/` (from `npm install`) + `postinstall`, Ledger wallet imports fail. `npm install` runs `npm/postinstall.sh` (shell completion + calls `postinstall.py`); CI runs `python3 npm/postinstall.py node_modules/@ledgerhq` directly.

**Never use bare `deno test -A`** — tests require the generated `.env/banq.testnet.env`. Use `npm test` or run `deno run -A cfg/generate.ts --network=testnet && deno test -A --env=.env/banq.testnet.env`.

## Config files

YAML is the source of truth in `yml/` (`yml/banq.{net}.yaml` committed, `yml/banq.{net}.local.yaml` gitignored). `cfg/generate.ts` flattens the layers into a dotenv artifact (`.env/banq.{net}.env`, gitignored) used by tests via `--env`. The CLI, MCP, and idx entry points load config at runtime (`cfg/runtime.ts`, `cfg/network.ts`): source runs include the local overlay, compiled binaries embed both base YAML files via `--include` and use base only.

- **Run (dev)**: `deno run -A ./banq-cli/cli-main.ts` (runtime config, local overlay; default mainnet, `--testnet` for Fuji); `deno run -A ./banq-idx/idx-main.ts` for indexing diagnostics
- **Test (dev)**: base + local overlay → `deno run -A cfg/generate.ts --network=testnet && deno test -A --env=.env/banq.testnet.env`
- **Build/CI**: base only (`--no-local`), no secret/override overlay

Key sections: `provider.urls`, `accounts.private_key`/`hd_path`, `contract_run` (v11a / v11b / v11c, default v11c), `contracts.caps` / `contracts.pools` (per-run addresses; per-pool cap overrides live under `contracts.caps.<POOL>` and flatten to `contracts.pool_caps`), `contacts` (role labels). Flattening emits the legacy runtime env keys: `PROVIDER_URL`, `CONTRACT_RUN`, `PRIVATE_KEY`, `HD_PATH`, `{PREFIX}_ADDRESS_{RUN}`, `{ROLE}_ADDRESS`.

**⚠️ Every `0x…` address must be double-quoted in YAML** — an unquoted `0x…` scalar is parsed as a number by the YAML parser, dropping leading zeros/casing; `cfg/generate.ts` rejects it with a validation error.

Static addresses flatten to `{PREFIX}_ADDRESS_{RUN}` (`CAPS_ADDRESS_{run}`, `P{id}_ADDRESS_{run}`, per-pool `{POOL}_CAPS_ADDRESS_{run}`) plus `{ROLE}_ADDRESS` contacts; resolve via `env/find-by.ts` (`address_by(prefix, run)`). Tokens (XPOW/APOW), oracles (T000…) and ACMA are **not** in env — `env/registry.ts` discovers them on-chain (`pool.tokens()`/`oracle()`/`authority()`), memoized per `(chainId, run)`. `RunVersion` union in `contract/version.ts` (re-exported by `arg/types.ts`) is the source of truth for valid runs; ABIs live in `contract/abi/version/`. `contacts` flatten to `{ROLE}_ADDRESS` (role/actor addresses, used for ACMA name display). Watch for v11b renames vs v11a: `refreshed→fresh` (Oracle, shared in `contract/read/contracts.ts`), `harvest→fetch` / `harvestPols→fetchPol` (Pols/Vault), `parameterOf→paramOf` (shared `param_of`), `dt→delta`/`delta_` (uint256→uint40). v11c reuses the v11b ABI surface (identical ABIs) and is the current default run. P007/P008 (ARENA/COQ) are retired and no longer configured.

**CI loads base only** (`--no-local`), no `.local` overlay. Local dev includes the `.local` overlay.

## Directory map

| Directory | Purpose |
|---|---|
| `banq-cli/` | CLI entry point (`cli-main.ts`), command router (`cli-router.ts`), arg parsing |
| `banq-cli-cmd/` | CLI command impls, each with co-located `.test.ts`, plus CLI-only helpers in `tool/` (formatting, plotting, write helpers) |
| `banq-idx/` | Sole shared, signer-free indexing layer: scan primitives (`scan/`), event source/cursor/scan/tuner/manifest (`events/`), ACMA events/state/cache/role index (`acma/`), holder index/model/target/query/Routescan client/runner (`holders/`), engine primitives (`engine/`), plus the `idx-main.ts` CLI entry; library modules have no CLI/MCP/wallet imports and no stdout writes |
| `banq-idx-cmd/` | `banq-idx` CLI command impls (`status`, `doctor`, `roles`, `holders`, `events`) and tests; signer-free, no stdout writes, returns structured data/text for `idx-main.ts` to print |
| `banq-mcp/` | Separate `banq-mcp` binary: entry (`mcp-main.ts`), args (`mcp-args.ts`), help (`mcp-help.ts`), server/context wiring, MCP error and logging adapters |
| `banq-mcp-cmd/` | MCP tool impls, one file per tool named in kebab-case after the tool (e.g. `get-holders.ts`), shared helpers in `tool/`, model-facing text in `prompts/` (`summary.ts`, `errors.ts`), shared types in `types.ts`, registration in `index.ts` |
| `contract/` | Shared signer-free protocol core: `abi/` (versioned ABIs), `read/` (contract factories/version shims, positions, wrappers, market, oracle, PoW, pure rate math), `events/event-catalogue.ts`, `version.ts`, `revert-reason.ts` |
| `banq-cli-cmd/tool/` | CLI-only protocol helpers (formatting, plotting, write/PoW tx helpers) |
| `arg/` | Modular positional arg and option parsers |
| `cfg/` | Config tooling: `types.ts`, `load.ts`, `flatten.ts`, `generate.ts` |
| `yml/` | YAML config source of truth: `banq.{net}.yaml` + gitignored `banq.{net}.local.yaml` |
| `env/` | On-chain discovery registry (`registry.ts`: tokens/oracles/ACMA, memoized per chain+run), address lookup (`find-by.ts`), reverse cache |
| `function/` | Generic signer-free utilities: `address.ts` (`addressOf`/`abbressOf`), type conversions, `provider.ts`, `map-by.ts`, `with-retry.ts`, `block-range.ts`, `power-set.ts`, `rel-delta.ts` |
| `wallet/` | Private-key or Ledger hardware wallet signer adapters |
| `pow/` | WASM proof-of-work mining |
| `test/` | Integration (`anvil`-forked testnet), failure, shared Anvil harness |
| `test/mcp/` | Shared MCP fixtures/in-memory transport, boundary + stdout-purity tests |
| `constant/` | `UNIT_BIG` (10^18 bigint), `UNIT_DEC` (Decimal) |
| `npm/` | `postinstall.sh` (shell completion + Ledger fix) and `postinstall.py` |

`banq-cli*` and `banq-mcp*` both import the shared `banq-idx/`, `contract/`, and `function/` layers one-way; neither imports the other's layer. `banq-idx/` builds on `contract/`, `function/`, `env/`, and config types. `banq-idx/` is the sole home for indexing and indexing-related scans (event source/cursor/scanning, holder/ACMA indexes, log and deploy-block scans, Routescan client). `banq-idx/idx-main.ts` is the only file allowed to import `banq-idx-cmd/` and write stdout; `banq-idx-cmd/` is the signer-free CLI command surface and is never imported by CLI/MCP. `contract/` is signer-free protocol core and must not import `banq-idx/`, `banq-cli*`, `banq-mcp*`, or `wallet/`; `function/` must not import `contract/` or `banq-idx/`; `banq-idx/` library modules must not import `banq-cli*`, `banq-mcp*`, `banq-idx-cmd/`, or `wallet/`. `test/mcp/boundary.test.ts` enforces these edges, including build permission isolation (only `banq-idx` tasks grant `--allow-write`). Full architecture: `ARCHITECTURE.md`.

## Indexing tool (`banq-idx`)

A separate diagnostic/operations binary, `banq-idx/idx-main.ts`, built as `banq-idx` and shipped with the same release as `banq` and `banq-mcp`. It shares the signer-free `banq-idx/` library and is **the sole persistent index-state writer**.

- **Commands**: `status` (read-only provider/cache inventory), `doctor` (config/provider/contract/cache write/integrity checks), `roles` (ACMA scan + cache update), `holders` (one-shot holder index), `events` (fixed-range event scan; no cursor support).
- **Network**: default mainnet; `--mainnet` / `--testnet` / `--network` / `BANQ_IDX_NETWORK`.
- **Permissions**: `--allow-env --allow-net --allow-read --allow-write`; no `ffi` or `sys`. CLI/MCP builds have no `--allow-write`.
- **State ownership**: ACMA cache at `$XDG_CACHE_HOME/banq-cli/acma` (or platform equivalent), `${chainId}-${acma}.json`, atomic temp+rename writes. CLI `acma` reads the cache only; `banq-idx roles` refreshes it. No cross-process lock; run one cache writer at a time.
- **Scope limit**: a separate `banq-idx` process sees disk cache and RPC only, not live in-memory indexes inside a running `banq-mcp`. It is not a daemon or IPC service.
- **Build**: `deno task build-banq-idx` / `deno task build-banq-idx-{os}-{arch}`, output `dist/banq-idx.{arch}-{os}.{run|exe}`. See `ARCHITECTURE.md` for the indexing architecture and layer rules.

## MCP server (`banq-mcp`)

A separate read-only entry point, `banq-mcp/mcp-main.ts`, built as `banq-mcp`
(not a `banq mcp` subcommand). It serves fourteen read-only tools over stdio and is
the agent's toolbelt, never its signer.

- **No signer in the graph.** `banq-mcp` imports `function/provider.ts` (which
  wraps `function/provider-pool.ts`) and never `wallet/index.ts`, `pk-wallet.ts`,
  `hw-ledger-wallet.ts`, or any `banq-cli/**`. `test/mcp/boundary.test.ts`
  walks `deno info` and fails on a violation; it also checks the reverse (the
  CLI graph never reaches `banq-mcp/**` or the MCP SDK).
- **stdout is the protocol.** All diagnostics go to `banq-mcp/mcp-log.ts`
  (stderr). Never import `function/json.ts` (it patches `BigInt.toJSON`) or a
  printer/spinner module. `test/mcp/stdout.test.ts` spawns the compiled binary
  and asserts every stdout line is JSON-RPC. It only spawns an artifact built
  for the host (`dist/banq-mcp.{arch}-{os}`), so those two tests are **silently
  skipped** unless `deno task build-banq-mcp` has been run (CI builds it before
  testing); a release job that cross-compiles (linux arm64 on an x64 runner)
  skips them instead of trying to run a foreign ELF, which falls through to
  `/bin/sh` and exits 2.
- **Network selection.** Defaults to mainnet; `--mainnet` / `--testnet` /
  `--network` / `BANQ_MCP_NETWORK` select `yml/banq.{net}.yaml`. Source runs
  include the local overlay; compiled binaries embed base YAML only via
  `--include`. The provider chain id is verified at startup.
- **Permissions.** `--allow-env --allow-net --allow-read` only: no `ffi`, `sys`,
  or `write`.
- **Build.** `deno task build-banq-mcp-{os}-{arch}` (six targets) or
  `deno task build-banq-mcp` for the current platform; output
  `dist/banq-mcp.{arch}-{os}.{run|exe}`, one binary for both networks.
  The CLI mirrors this layout: `build-banq-cli-{os}-{arch}` / `build-banq-cli`, output
  `dist/banq.{arch}-{os}.{run|exe}`.
- **SDK types.** The MCP SDK's subpath `types` map is broken for Deno; typed
  bindings live in `banq-mcp/mcp-sdk.ts` (`@ts-ignore` on the `.js` value
  imports, types from the extensionless specifier).
- **Tool output boundary.** A tool defines `run(ctx, args)` returning structured data plus a pure renderer; `ToolDef` (`tool/define.ts`) and `tool/schema.ts` own the MCP envelope, success text (`prompts/summary.ts`), and error wording (`prompts/errors.ts`). `ToolError` carries reason/code/params and is rendered and clipped at the boundary; tool logic must not construct `ToolOutput`, call `respond`, or throw pre-worded errors.
- **Tool semantics.** `get_caps` uses pool-level `capSupply`/`capBorrow` and
  optionally returns a user's remaining mint room via `capSupplyOf`/`capBorrowOf`;
  `get_position` returns principal (`balanceOf`), interest-accrued `totalOf`,
  `lockStateAt` (user + pool-wide) and wrapper shares/assets; `get_holders`
  queries Routescan `tokenholderlist` for supply/borrow position holders
  (pool + token + mode required, default limit 10/max 100) with a 3-minute TTL
  cache and in-flight coalescing; `source` is `auto` (default: Routescan then
  fallback), `routescan` (no fallback), or `rpc` (skip Routescan). An always-on
  in-memory RPC `Transfer`-log index is prewarmed at `banq-mcp` startup for all
  configured positions/wrappers with bounded concurrency (1 background + room
  for interactive), scans from deploy block in adaptive chunks, refreshes with
  a 12-block reorg overlap, and halts/retries on total-supply mismatch;
  `BANQ_MCP_HOLDERS_PREWARM=0` opts out of startup prewarm and background
  holder/role indexing pauses while `get_events` is active; fallback
  responses carry `source: "rpc"`, `fallback`, `status`
  indexing/ready/stale/error, `scan` metadata, and `explorer_error` only when
  Routescan was attempted. Partial balances are never published until the full
  scan is ready; tool requests only read snapshots. `wrapped: true` (supply
  only) lists holders of the ERC-4626 wrapper shares and converts shares to
  assets. Optional `BANQ_ROUTESCAN_API_KEY` / `ROUTESCAN_API_KEY` from runtime
  env; `get_vault` covers
  vault totals/fees/POL + wrapper state; `get_pool_config` covers addresses,
  weights/LTV, lock bonus/malus and rate models. `get_pow_difficulty` takes
  `token`/`amount` (difficulty is amount-sensitive; `amount` is required and
  must be positive for supply/borrow, while liquidate uses `partial_exp`);
  `get_oracle` returns
  quote/bid/ask/mid/spread/freshness, feed `getQuotes`/`getCumulative` data and
  retwap sample status (`getFeed` delta, `LIMIT_ID`, `refreshDifficulty`);
  `get_rates` uses `vault.util()`, never the 500k-block `banq-cli-cmd/tool/utils.ts` scan.
  `list_roles` replays ACMA logs over a bounded window (20k blocks) and flags
  `partial`. Version renames: v11a `parameterOf`/`refreshed`/`pols*` vs
  v11b/v11c `paramOf`/`fresh`+`stale`/`pol*`.
- **Historical events.** `get_events` is a demand-driven RPC log scanner with no
  background history worker; `list_event_types` is its static catalogue. The
  `EventSource`, cursor, event scanning, and `RoutescanHolderList` all live in
  `banq-idx/` (`events/`, `holders/routescan.ts`); MCP retains only context
  wiring, error mapping, and tool rendering. `contract/events/event-catalogue.ts`
  remains the shared protocol event schema. With
  no lower bound it scans the seven days before the anchored upper block,
  newest first; each page is bounded by `max_blocks` and `deadline_ms`, and a
  page with `next_cursor` is incomplete even when empty. Amounts are decoded
  only when emitted; token decimals come from the asset or share contract.
  Cursors are self-contained and invalidated by a reorg of their anchor. Active
  pool addresses are included automatically; retained retired deployments live
  under `events.contracts` in the network YAML, with optional `events` settings
  (`window_days`, `max_blocks`, `deadline_ms`, `request_timeout_ms`,
  `chunk_blocks`, `chunk_blocks_max`). Log requests batch addresses (≤10, with
  fallback splitting), each chunk has a request timeout inside the scan deadline
  (slow requests shrink the chunk and yield an incomplete cursor page), and an
  adaptive per-context chunk tuner grows chunks on fast responses, shrinks to fit
  the remaining deadline, and persists learned size across cursor pages; child
  contract discovery is cached per pool/family. Timestamp resolution calibrates
  a recent block rate, estimates the target block and brackets with exponential
  probes and guarded interpolation, avoiding pruned history; out-of-history
  timestamps return structured `not_found` guidance.
  Block reads retry transient nulls and fall back from an unavailable tip. The `token` filter matches the event's
  market/underlying token (wrapper contracts match their resolved asset token);
  vault/wrapper share amounts appear only in the emitted event amounts.
  Validation errors from `get_events` return structured
  `invalid_argument`/`invalid_cursor` reasons through the handler.

## Architecture notes

- **Lazy command loading**: Commands are `import()`-ed on first use via `LazyCommandFn` map.
- **Command dispatch**: `cli_banq(args)` is an async generator yielding `[Command, Argument[], Result[]]` tuples. Tests use `cli_next(args)` for single-command extraction.
- **Dry-run by default**: All tx commands need `--broadcast` (`-Y`) to actually execute. Without it, returns `[args, [false]]`.
- **Address convention**: All addresses are `bigint` internally. `addressOf(n)` (aliased `x`) → checksummed hex. `abbressOf(n)` (aliased `y`) → abbreviated `0xABCD…1234`. CLI hex literals use `n` suffix (`0x123abcn`).
- **Config**: YAML layers in `yml/` are loaded at runtime (`cfg/runtime.ts` shared by all three entry points; MCP and idx never apply signer keys to their process env) or flattened to dotenv by `cfg/generate.ts` for tests `--env`; `cfg/flatten.ts` is the single canonical inverse mapping. `RUN_VERSIONS`/`resolve_run_version` in `arg/types.ts` are canonical.
- **All ethers.js Contract calls are async**, including view/pure functions — always `await`.
- **RPC failover**: `provider.urls` feeds `function/provider-pool.ts` (sticky random endpoint, 60s cooldown + circular rotation on error); tokens/oracles are discovered from deployed pools, not env (`env/registry.ts`, memoized per `(chainId, run)`; `discover_clear()` resets for tests).
- **Universal flags**: `--json`/`-j` (output format), `--no-progress`/`-P` (suppress spinner; needed when piping `xpow-mine` → `xpow-mint`).
- **PoW timeout**: Supply/borrow may need proof-of-work (default 300s timeout).
- **Shell completion**: `banq-completion.bash` at repo root. All commands implement `args.list_options`.
- **`--watch` variants** (reindex, retwap, track-position): `--watch` (live WebSocket), `--watch=DLT` (last N blocks), `--watch=DLT@IDX` (chunked history), `--watch=DLT@all` (binary-search deploy block, walk forward).
- **`acma` subcommands**: Internal router in `banq-cli-cmd/acma.ts` — `show`, `roles`, `members`, `targets`, `hierarchy`, `delays`, `logs`.

## Command implementation pattern

Every `banq-cli-cmd/` command follows this structure:
1. Check `args.list_options` (shell completion) → return early if true
2. Parse positional args from `args.rest` via `arg_*()` parsers
3. If `!args.broadcast`, return dry-run result: `[[amount, symbol], [false]]`
4. Create wallet via `wallet(args)` (use `wallet(args, true)` for read-only)
5. Interact with contracts, return `[Argument[], Result[]]` tuple
6. Catch ethers.js `isCallException` for revert reasons

## Testing

```ts
import { cli_next } from "../banq-cli/cli-router.ts";
Deno.test("banq -p P000 [supply, 1.0, APOW]", { permissions: { env: true } }, async () => {
  const args = { pool: "P000", rest: ["supply", 1.0, "APOW"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["supply", [1.0, "APOW"], [false]]);
});
```

- Tests exercise dry-run mode — no broadcast, no transactions.
- `test/` integration tests auto-skip if `anvil` not on `$PATH` (uses `ignore: !ANVIL_AVAILABLE`).
- Co-located tests: `supply-tokens.test.ts` next to `supply-tokens.ts`.

## Build

- Current platform: `deno task build-banq-cli` (wraps `build-banq-cli.ts`).
- Specific target: `deno task build-banq-cli-{os}-{arch}`
  - **os**: `linux`, `macos`, `mswin`
  - **arch**: `x86_64` (alias `x64`), `aarch64` (alias `arm64`)
- Output: `dist/banq.{arch}-{os}.{run|exe}` — one binary for both networks.
- Release: auto on `v*` tags, all combos (excl. Windows ARM64).

## Code style

- **Strongly prefer `const`** over `let`. Use `let` only when reassignment is unavoidable.
