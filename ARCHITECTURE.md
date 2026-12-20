# Architecture

This repository ships three binaries that share a signer-free protocol core and a single indexing library:

| Binary | Entry point | Role | Persistent writes |
|---|---|---|---|
| `banq` | `banq-cli/cli-main.ts` | Lending/borrowing CLI with dry-run default and optional wallet/Ledger signing | No |
| `banq-mcp` | `banq-mcp/mcp-main.ts` | Read-only MCP stdio server exposing protocol and index queries as tools | No |
| `banq-idx` | `banq-idx/idx-main.ts` | Indexing diagnostics and operation CLI; sole owner of persistent cache writes | Yes (ACMA cache) |

All three binaries embed both base YAML configs (`yml/banq.mainnet.yaml`, `yml/banq.testnet.yaml`) and select the network at runtime. Source runs include the gitignored local overlay; compiled binaries use base config only.

## Layer map and dependency direction

```text
                    banq-cli/          banq-mcp/          banq-idx/ (idx-main.ts)
                        |                  |                       |
                        v                  v                       v
                  banq-cli-cmd/      banq-mcp-cmd/          banq-idx-cmd/
                        \                  |                       /
                         \                 |                      /
                          v                v                     v
                         +---------------- banq-idx/ ----------------+
                         |                    |
                         v                    v
                  contract/ + env/       function/
                         |
                         v
                       arg/ (types) / cfg/ (config and runtime)
```

The important dependency rules are enforced by `test/mcp/boundary.test.ts`:

- `banq-idx/` is the sole shared indexing library. Apart from the `banq-idx/idx-main.ts` entry point, it never imports `banq-idx-cmd/`, `banq-cli*`, `banq-mcp*`, `wallet/`, `function/json.ts`, the MCP SDK, or the CLI spinner, and it never writes to stdout.
- `banq-idx/idx-main.ts` is the only file allowed to import `banq-idx-cmd/` and print CLI output. It never imports `wallet/` or the CLI/MCP surfaces.
- `banq-idx-cmd/` is a signer-free CLI surface. Commands return structured `{ data, text }` results; the entry point owns printing and exit codes. It never imports `banq-cli*`, `banq-mcp*`, `wallet/`, `function/json.ts`, the spinner, or the MCP SDK.
- CLI and MCP command layers never import `banq-idx-cmd/`; they consume `banq-idx/` directly.
- `contract/` is signer-free protocol core. It must not import `banq-idx/`, `banq-cli*`, `banq-mcp*`, or `wallet/`.
- `function/` is generic signer-free utilities and must not import `contract/` or `banq-idx/`.
- `banq-mcp` must not reach `wallet/` or any CLI surface; `banq` must not reach the MCP surface or SDK.
- Only `banq-idx` build tasks grant `--allow-write`. CLI and MCP build tasks stay without write permissions.

## Runtime configuration

- YAML in `yml/` is the source of truth. `cfg/runtime.ts` loads base + optional local overlay, resolves the network, contract run, and provider URL ring. `cfg/generate.ts` flattens the same config into `.env/banq.{net}.env` for the test suite.
- Network selection is shared (`cfg/network.ts`): explicit flags override the surface-specific environment variable (`BANQ_NETWORK` for `banq`, `BANQ_MCP_NETWORK` for `banq-mcp`, `BANQ_IDX_NETWORK` for `banq-idx`).
- The provider ring (`function/provider.ts` + `provider-pool.ts`) supports a sticky endpoint with cooldown and circular rotation on failure. It constructs no signer.
- `banq-mcp` and `banq-idx` apply config values to their process environment without signer keys (`PRIVATE_KEY`/`HD_PATH` are never applied).
- Wallet handling exists only in `wallet/`, used by signed `banq` commands. `banq-mcp` and `banq-idx` are signer-free.

## Surface structure

### CLI (`banq`)

- `banq-cli/` parses arguments, dispatches lazy commands, formats results, and owns the optional spinner/output.
- `banq-cli-cmd/` contains one implementation per command with co-located tests; CLI-only formatting/plotting/write helpers live in `banq-cli-cmd/tool/`.
- Transactions are dry-run unless `--broadcast`/`-Y` is passed.
- ACMA commands read the ACMA cache but do not persist updates; cache refresh belongs to `banq-idx`.

### MCP server (`banq-mcp`)

- `banq-mcp/` owns startup, stdio transport, context wiring, logging, MCP error mapping, and tool registration.
- `banq-mcp-cmd/` contains one file per tool plus pure model-facing text (`prompts/summary.ts`, `prompts/errors.ts`), shared helpers (`tool/`), and types.
- stdout is reserved for JSON-RPC; diagnostics go to stderr.
- Tools return structured data through the `ToolDef` boundary; tool logic does not construct envelopes or render pre-worded errors.
- Background `RoleIndex` and `HolderIndex` run inside the MCP process; queries read snapshots. `EventSource` history scans are demand-driven.

### Indexing tool (`banq-idx`)

`banq-idx` is a separate executable for operational inspection and verification. It shares the indexing library with CLI and MCP but has its own flag/config/output surface:

```sh
banq-idx [--mainnet|--testnet|--network <net>] [--rpc <url>]... [--run <version>] <command> [options]
```

Commands:

- `status [--json]` — read-only network/provider/cache inventory. It reports that its state scope is disk cache + RPC, not another process's in-memory indexes.
- `doctor [--json]` — active checks: config, provider chain/head, configured pool code, cache directory write probe, and cache integrity. Exits non-zero on failure.
- `roles [--pool P000|--acma 0x...] [--from-block N] [--to-block N] [--max-blocks N] [--no-cache]` — resolves ACMA, scans/reconstructs state through `scan_acma_cached`, and updates the ACMA cache when caching is enabled.
- `holders <TOKEN> --mode supply|borrow [--pool P000] [--wrapped] [--limit N] [--page N]` — resolves a position/wrapper target and runs the one-shot holder index, reporting snapshot metadata and rows.
- `events [--pool P000] [--token T] [--user 0x...] [--type NAME]... [--from-block N] [--to-block N] [--from ISO] [--to ISO] [--order asc|desc] [--limit N]` — runs a fixed-range event scan through the shared `EventSource` and `scan_events` pipeline and reports range/page/scan metadata. It has no cursor support in this version.

`banq-idx` permissions are `--allow-env --allow-net --allow-read --allow-write`; it does not need `ffi` or `sys`. All three binaries are shipped together in the release bundle, but they remain separate executables because Deno permissions are per binary.

## Indexing library (`banq-idx/`)

`banq-idx/` is signer-free, stdout-free, and shared by CLI, MCP, and the `banq-idx` surface. Its modules are grouped by domain.

### Engine primitives (`banq-idx/engine/`)

- `error.ts` — `IndexError(reason, message)` with stable machine-readable reasons, plus `classify_index_error`/`describe_index_error` for consistent reason/message extraction (timeouts, RPC failures, revert classification, message clipping).
- `deadline.ts` — bounded deadline helpers.
- `params.ts` — default log chunk size and reorg overlap (`overlap_from`).

### Scan primitives (`banq-idx/scan/`)

- `block-search.ts` — binary search for the earliest block where a contract has code.
- `log-scan.ts` — range `eth_getLogs` scan with adaptive shrink on provider range limits.

These are stateless scan primitives. All persistent indexing and indexing-related scanning lives under `banq-idx/` rather than `contract/`.

### Event indexing (`banq-idx/events/`)

- `source.ts` — `EventSource`: anchor/range resolution (ISO times or block range, default seven-day window), timestamp bracketing with guarded interpolation, block reads with retry/fallback, contract discovery from config manifest or registry, child position/vault/wrapper discovery, token metadata caching, wrappers asset resolution, reorg anchor verification, and page enrichment (amounts with decimals).
- `scan.ts` — `scan_events`: directional (`asc`/`desc`) decoded log scanning with bounded work budgets (blocks/deadline/request timeout), batching/splitting, decode failure counts, and continuation positions; integrates `ChunkTuner`.
- `chunk-tuner.ts` — adaptive `eth_getLogs` chunk sizing learned from latency and capped by remaining deadline.
- `cursor.ts` — opaque event page cursor encode/decode (versioned, checksummed, chain-bound, anchor-bound, validated query) used by MCP `get_events`. The `banq-idx events` diagnostic command does not accept cursors.
- `manifest.ts` — builds the historical contract manifest from active pool config plus retained `events.contracts`.

`contract/events/event-catalogue.ts` remains in `contract/` as the protocol event schema (event types, topics, decode definitions); `banq-idx/events/` owns scanning and source behavior around it.

### ACMA indexing (`banq-idx/acma/`)

- `acma-types.ts` — ACMA event, role/member/target state, and JSON cache types.
- `acma-events.ts` — event decoding from ABI logs, deploy-block lookup, and display kind mapping.
- `acma-state.ts` — state reconstruction by replaying decoded events (grants/revokes/labels/delays/targets).
- `acma-cache.ts` — ACMA file cache load/save with atomic temp-file + rename, plus read-only inventory/validation (`acma_cache_dir`, `list_acma_cache`). Default path preserves the existing `~/.cache/banq-cli/acma` (or `XDG_CACHE_HOME`/`LOCALAPPDATA`) location and `${chainId}-${acma}.json` format.
- `cache.ts` — `scan_acma_cached`: cache-aware incremental ACMA log scan with optional progressive saves; read-only consumers can pass a store without `save`.
- `scan.ts` — ACMA-specific log scanning.
- `roles-index.ts` — background `RoleIndex` used by MCP `list_roles`: loads cache or bootstraps from chain, provisional fast window before deploy block is known, backfill, snapshot publishing, refresh timers, pause/resume, and retry/backoff.

### Holder indexing (`banq-idx/holders/`)

- `model.ts` — `RawHolder`, `HolderIndexSnapshot`, Transfer decode, balance updates, deterministic sorting, and snapshot state types.
- `target.ts` — resolves a supply/borrow position or its ERC-4626 wrapper target and wrapper metadata/failures.
- `query.ts` — resolves a user `pool + token + mode + wrapped` query into a concrete holder target (symbol/address resolution and registry lookup) without starting indexing.
- `discover.ts` — enumerates configured position and wrapper targets for MCP background prewarm.
- `routescan.ts` — Routescan `tokenholderlist` client with TTL cache, in-flight coalescing, bounded LRU-like eviction, minute-bucketed cache buster, retries, and shared `IndexError` reasons.
- `holders-index.ts` — background `HolderIndex` used by MCP fallback queries: per-target worker, deploy-block resolution, adaptive log scan from deploy, reorg overlap refresh, total-supply verification, priority/pinned scheduling, idle eviction, and bounded interactive/background concurrency. Partial balances are not published as ready.
- `run.ts` — one-shot `run_holder_index` used by CLI/idx diagnostics; waits for a terminal snapshot and always stops timers.

### Foreground vs background state

| Process | Indexing behavior | Persistence |
|---|---|---|
| `banq` | One-shot holder query, foreground ACMA scan reading cache, read-only scans | No writes |
| `banq-mcp` | Background `RoleIndex` and prewarmed `HolderIndex`; demand-driven `EventSource`; in-memory Routescan TTL cache | No writes |
| `banq-idx` | One-shot diagnostics / holder index / ACMA scan / fixed-range event scan | ACMA cache writes only |

MCP queries read snapshots and never await background indexing. Holder fallback responses expose status/phase/range/lag/errors; role responses expose snapshot coverage/freshness. `EventSource` and Routescan caches are process-local.

### State ownership and limitations

- `banq-idx` is the only binary allowed to write persistent index state. Today the only persistent artifact is the ACMA cache. File writes are atomic (`tmp` + rename).
- There is no cross-process lock; concurrent `banq-idx` cache writers are not coordinated. Run one cache-refreshing writer at a time.
- A separate `banq-idx` process cannot inspect the live in-memory indexes of a running `banq-mcp`. `banq-idx status` explicitly reports its scope as disk cache and RPC. Live MCP diagnostics come from MCP tool responses/logging.
- There is no daemon, IPC bus, or shared live index service in this phase.
- `events` in `banq-idx` is a fixed-range diagnostic scan; cursor pagination remains part of MCP `get_events`.

## Verification and tests

- Unit tests live next to source files. MCP and CLI behavior is protected by co-located tests plus in-memory fixture providers under `test/mcp/`.
- `test/mcp/boundary.test.ts` enforces dependency edges, stdout purity, signer-free graphs, indexing implementation location, and build permission isolation.
- `npm test` runs `test:cli`, `test:cmd`, `test:idx` (`banq-idx/` + `banq-idx-cmd/`), and `test:mcp` (MCP, cfg, npm); no Anvil is required.
- `npm run test:all` adds integration tests requiring Anvil on `$PATH`.
- CI runs formatting, install/postinstall checks, `deno check`, `deno lint`, config generation, builds the MCP and idx binaries, then runs the test suite.
- Release builds package `banq`, `banq-mcp`, and `banq-idx` artifacts together for each supported platform/architecture.

## Extension rules

- Add indexing, scanning, cache, model, or source logic to `banq-idx/`; keep `contract/` as protocol core.
- Add a new `banq-idx` user-facing command under `banq-idx-cmd/`, return structured data/text, and keep printing/exit logic in `banq-idx/idx-main.ts`.
- Do not import CLI/MCP/wallet/MCP SDK into `banq-idx/` or `banq-idx-cmd/`.
- Keep persistent writes owned by `banq-idx`; CLI and MCP must remain read-only for filesystem state.
- Preserve existing MCP and CLI wire/output semantics when sharing new logic; add tests and update boundary rules with each new layer edge.
