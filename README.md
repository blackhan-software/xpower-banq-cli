[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/blackhan-software/xpower-banq-cli)
[![CI Main](https://github.com/blackhan-software/xpower-banq-cli/actions/workflows/ci-main.yml/badge.svg)](https://github.com/blackhan-software/xpower-banq-cli/actions/workflows/ci-main.yml)

# XPower Banq CLI: Lending & Borrowing

> Lend and borrow XPOW & APOW tokens; see also [xpowermine.com]! ⛏️⚡️

[xpowermine.com]: https://www.xpowermine.com

![XPower Banq CLI](./etc/banq-cli.png)

## Build

⚒️ Install dependencies: requires [deno] `v2.0.0` (or higher)

```sh
deno install
```

👷 Build the `banq` CLI: one binary for both networks, for Linux, macOS and Windows (64 bit)

```sh
deno task build-banq-cli
```

🤖 Build the read-only MCP server (`banq-mcp`): one binary for both networks

```sh
deno task build-banq-mcp
```

🏗️ Build the indexing diagnostics CLI (`banq-idx`): one binary for both networks

```sh
deno task build-banq-idx
```

[deno]: https://deno.com/

## Installation

💾 Copy `banq.x86_64-*.run` (or `*.exe`) to an installation folder:

```sh
[sudo] cp ./dist/banq.x86_64-linux.run /usr/local/bin/banq
```

The same binary serves both networks; pass `--mainnet` (default) or `--testnet`.

🏦 Mark `banq` as an executable: on Linux (et al.)

```sh
[sudo] chmod +x /usr/local/bin/banq
```

## Usage

🌐 Choose the network: optional (default: mainnet)

```sh
banq --mainnet ... # Avalanche C-Chain (43114) [default]
banq --testnet ... # Fuji (43113)
```

> `--network mainnet|testnet` and `BANQ_NETWORK=mainnet|testnet` are also
> supported; explicit flags override the environment variable.

📜 Define the contract-run version: optional

```sh
export CONTRACT_RUN=v12a # default; v11b, v11c, v12a.
```

🌐 Define the URL of an Avalanche RPC provider: optional

```sh
export PROVIDER_URL=https://avalanche.publicnode.com,https://api.avax.network/ext/bc/C/rpc # default (mainnet)
```

> **RPC override:** `PROVIDER_URL` accepts a comma-separated list. Passing
> `--provider-url` (or `--rpc` to `banq-mcp`) replaces the entire built-in ring;
> include every endpoint you want to keep.

🔑 Define the private-key of your user account: conditional

```sh
export PRIVATE_KEY=0x... # required -- unless the Ledger HW is used
```

> **Security:** Use a *space-prefixed* export to skip shell history,
> like `> export PRIVATE_KEY=0x...`; never pass a private key as a
> CLI argument — it is visible via `ps aux`! The legacy `--private-key`/`-k`
> argument is deprecated, hidden from help/completion, and prints a warning
> when used; prefer `PRIVATE_KEY` env/config or `--ledger`.

🏦 Invoke the `banq` command-line interface:

```sh
banq --help
```

```sh
banq <command> <argument(s)> [--option(s)]
```

### Output & Exit Codes

- Human output prints `<command> <args> [OK]` on success, `[!!]` for a dry run, and
  `[!! <reason>]` when a broadcast/call fails.
- `--json` prints one valid JSON array per result. Boolean results map to `"OK"`/`"!!"`,
  JSON string results are embedded as JSON values, and failures are encoded as
  `{"ok":false,"error":"..."}` in the result array.
- Exit codes: `0` on success, `1` for failed commands or argument errors, `2` for
  network/config resolution errors.
- Streaming commands emit line-delimited output directly: `--watch` variants and
  `reindex`/`retwap`/`track-position` watchers write one JSON object per event (NDJSON);
  `xpow-mine` and `xpow-mint` stream records (`--json` emits JSON lines, otherwise
  `[ ⚡ ] key=value ...` lines). Streaming diagnostics go to stderr; pass `--no-progress`
  (`-P`) when piping. `--verbose`-style prefixes are not added to streamed lines.

### Position Management

💸 Supply `APOW` tokens: into `pool=P000`

```sh
banq supply 1.0 APOW [--pool=P000] [-Y|--broadcast]
```

💳 Borrow `XPOW` tokens: from `pool=P000`

```sh
banq borrow 1.0 XPOW [--pool=P000] [-Y|--broadcast]
```

🤑 Settle `XPOW` tokens: into `pool=P000`

```sh
banq settle 1.0 XPOW [--pool=P000] [-Y|--broadcast]
```

💰 Redeem `APOW` tokens: from `pool=P000`

```sh
banq redeem 1.0 APOW [--pool=P000] [-Y|--broadcast]
```

### Position Reindexing

🎡 Reindex supplied `APOW` tokens: in `pool=P000`

```sh
banq reindex APOW --mode=supply [--pool=P000] [-Y|--broadcast]
```

🎡 Reindex borrowed `XPOW` tokens: in `pool=P000`

```sh
banq reindex XPOW --mode=borrow [--pool=P000] [-Y|--broadcast]
```

### User Management

🏥 Health of `$USER`'s positions: in `pool=P000`

```sh
banq health-of $USER [--pool=P000] [-Y|--broadcast] # USER=0x..
```

💦 Liquidate `$USER`'s positions: in `pool=P000`

```sh
banq liquidate $USER [--pool=P000] [-Y|--broadcast] # USER=0x..
```

### Oracle Management

💱 Refresh `XPOW/APOW` feed: for `oracle=T000`

```sh
banq refresh XPOW APOW [--oracle=T000] [-Y|--broadcast] # permissioned?
```

🔃 Retwap `XPOW/APOW` feed: for `oracle=T000`

```sh
banq retwap XPOW APOW [--oracle=T000] [-Y|--broadcast] # permissioned!
```

### Position Tracking & Caps

📊 Track supplied/borrowed position balances in `pool=P000`

```sh
banq track-position APOW --mode=supply [--pool=P000] [--watch[=DLT]] [-Y|--broadcast]
banq track-position XPOW --mode=borrow [--pool=P000] [--watch[=DLT]] [-Y|--broadcast]
```

🧢 Set or adjust supply/borrow caps

```sh
banq cap-limit APOW 1000 --mode=supply [--pool=P000] [--inc|--dec] [-Y|--broadcast]
```

> `pass` (`pa`) is an internal/pipe helper that echoes positional arguments; it is
> intentionally hidden from command listings and completions.

### Interest Rates

📈 Supply and borrow rate(s) of `XPOW`: in `pool=P000` at (±) index

```sh
banq rates-of XPOW [--pool=P000] [-@|--at=now] [-Y|--broadcast]
```

📉 Supply and borrow rate(s) of `APOW`: in `pool=P000` incl. history

```sh
banq rates-of APOW [--pool=P000] [-@|--at=all] [-Y|--broadcast]
```

### Access Manager (ACMA)

🔐 Show authorization matrix: compact role-to-address overview

```sh
banq acma [show] [-a|--addresses] [-Y|--broadcast]
```

📋 Show all roles with metadata:

```sh
banq acma roles [-Y|--broadcast]
```

👥 Show members with exec-delays:

```sh
banq acma members [-a|--addresses] [-Y|--broadcast]
```

🎯 Show target function-to-role mappings:

```sh
banq acma targets [-Y|--broadcast]
```

🌳 Show admin/guard hierarchy for exec roles:

```sh
banq acma hierarchy [-Y|--broadcast]
```

⏱️ Show grant-delays and target admin-delays (named targets only by default):

```sh
banq acma delays [-a|--addresses] [-Y|--broadcast]
```

📜 Show chronological event log with filters:

```sh
banq acma logs [-n 50] [-e granted,revoked] [-r POOL_CAP] [-a BOSS] [--asc] [--tx] [-Y|--broadcast]
```

### XPOW Mining & Minting

🏁 Initialize `XPOW` mining: run once per hour

```sh
banq xpow-init [-Y|--broadcast]
```

⛏️ Mine `XPOW` tokens: piped to e.g. `netcat` (OpenBSD)

```sh
banq xpow-mine [-Y|--broadcast] -Pj --pow-level=8 | nc 127.0.0.1 8765
```

⚡ Mint `XPOW` tokens: piped e.g. from `netcat` (OpenBSD)

```sh
nc -l 8765 | banq xpow-mint [-Y|--broadcast] -Pj [--batch-size=1] \
--max-priority-fee-per-gas=0 \
--max-fee-per-gas=500000000 \
--gas-limit=100000
```

🐋 Docker:

> See: https://hub.docker.com/r/xpowermine/miner

### APOW Claiming

🎁 Claim `APOW` tokens: for a single NFT

```sh
banq apow-claim APOW --nft-id=202500 [-Y|--broadcast]
```

📦 Batch-claim `APOW` tokens: for multiple NFTs

```sh
banq apow-claim-batch APOW --nft-id=202500,202503 [-Y|--broadcast]
```

## Indexing Tool (`banq-idx`)

🏗️ `banq-idx` is the standalone indexing diagnostics and operations CLI. It shares the signer-free indexing library with `banq` and `banq-mcp`. `banq-idx` and `banq` may persist the ACMA cache (`--allow-write`); `banq-mcp` remains read-only for persistent state. All three binaries ship together in the release bundle.

### Install

```sh
[sudo] cp ./dist/banq-idx.x86_64-linux.run /usr/local/bin/banq-idx
[sudo] chmod +x /usr/local/bin/banq-idx
```

### Run

🌐 The network defaults to mainnet: pass `--testnet` for Fuji, or use `--mainnet`, `--network mainnet|testnet`, or `BANQ_IDX_NETWORK=mainnet|testnet`. `--rpc <url>` is repeatable and replaces the built-in ring; `--run`/`-V` selects the contract run; `--json`/`-j` emits structured data.

```sh
banq-idx --testnet status --json
banq-idx --testnet doctor --json
banq-idx --testnet roles --pool P000 --json
banq-idx --testnet holders APOW --mode supply --pool P000 --limit 10 --page 1 --json
banq-idx --testnet events --pool P000 --type pool.supply --from-block 0 --to-block 200 --limit 10 --json
```

- `status` — read-only provider/cache inventory; state scope is disk cache + RPC, not another process's in-memory indexes.
- `doctor` — active config/provider/contract/cache write/cache integrity checks; exits non-zero on failure.
- `roles` — scans and reconstructs ACMA state, reports cache coverage, and updates the ACMA cache (also updated by `banq acma`). Supports `--acma`, `--from-block`, `--to-block`, `--max-blocks`, `--no-cache`.
- `holders` — queries Routescan's `tokenholderlist` for a position or wrapped supply target and reports totals and rows, with a bounded one-shot RPC log-index fallback when the explorer is unavailable.
- `events` — fixed-range diagnostic event scan with enriched events and range/page/scan metadata; `--max-blocks` and `--timeout` bound a page. Cursor pagination remains part of MCP `get_events`.

The ACMA cache keeps the existing platform cache path (`$XDG_CACHE_HOME/banq-cli/acma` or equivalent), one `${chainId}-${acma}.json` file per contract, written atomically. Completed scans advance the cached range even when no events were found, so later scans do not repeat already-checked blocks. There is no cross-process lock; avoid running concurrent cache-refreshing `banq acma` or `banq-idx roles` processes. See [AGENTS.md](./AGENTS.md) for the full indexing and layering design.

## MCP Server (Read-only)

🤖 `banq-mcp` is a read-only Model Context Protocol server for AI harnesses. It exposes fifteen tools over stdio — pools, positions, holders (suppliers/borrowers, including ERC-4626 wrapped supply positions), health, rates, caps, oracle quotes, PoW difficulty, ACMA roles, vault/wrapper state, pool configuration, historical protocol events, the event-type catalogue, and bundled skill delivery (`get_skill`) — and owns no wallet or key. It is a separate binary; there is no `banq mcp` subcommand.

`get_events` scans RPC logs on demand; it has no background history worker. Without a lower bound it queries the seven days before an anchored upper block, newest first, but each page is additionally bounded by a block/time budget, so a page with `next_cursor` is incomplete even when empty and must be continued with the cursor. Results include emitted token amounts with decimals—including vault and wrapper share amounts—and an opaque continuation cursor. The `token` filter matches the event's market/underlying token (symbol or address; wrapper contracts match their resolved asset token). Retired deployments can be retained for history under `events.contracts`, and optional `events` settings (`window_days`, `max_blocks`, `deadline_ms`, `request_timeout_ms`, `chunk_blocks`, `chunk_blocks_max`) tune the scan budget and chunking. Address lists are batched for RPC compatibility, transient null blocks are retried, timestamp resolution calibrates a recent block rate, estimates and brackets the target with bounded exponential probes and guarded interpolation, and returns clear `not_found` guidance for out-of-history ranges; slow or fast RPC responses adapt the chunk size to observed latency (persisting the learned size across cursor pages), slow RPC requests yield an incomplete page with `next_cursor` instead of failing, and background holder/role indexing pauses while an event query is active. Fetched raw-log chunks for confirmed blocks are cached in memory per MCP process (bounded, read-only, reorg-invalidated) so overlapping queries reuse finalized chunks while new head and confirmation-window blocks still scan live; responses are not persisted or made idempotent across head advances.

`get_holders` reads Routescan's token-holder list with a 3-minute in-process cache. Set `BANQ_ROUTESCAN_API_KEY` (or `ROUTESCAN_API_KEY`) when running the server if you have a key; keyless calls are attempted otherwise. An in-memory RPC `Transfer`-log index is warmed in the background at startup (bounded concurrency); it is used automatically when Routescan fails, or directly with `source: "rpc"` (`source: "auto"` is the default; `source: "routescan"` disables fallback). Set `BANQ_MCP_HOLDERS_PREWARM=0` to skip startup holder-index prewarm; on-demand indexing still works.

Fallback responses carry `source: "rpc"`, `fallback`, optional `explorer_error`, and scan metadata, returning `status: "indexing"` / `partial: true` with `holders: null` while the index warms up (retry shortly). `wrapped: true` returns holders of a token's ERC-4626 supply wrapper shares; unwrapped lists may show the wrapper contract itself as a holder.

### Install

```sh
[sudo] cp ./dist/banq-mcp.x86_64-linux.run /usr/local/bin/banq-mcp
[sudo] chmod +x /usr/local/bin/banq-mcp
```

🔎 Check the tool catalogue (written to stderr, then exits):

```sh
banq-mcp --list-tools
```

### Run directly

🌐 The network defaults to mainnet: pass `--testnet` for Fuji, or use `--mainnet`, `--network mainnet|testnet`, or `BANQ_MCP_NETWORK=mainnet|testnet`.

```sh
banq-mcp --mainnet \
  [--rpc https://avalanche.publicnode.com] \
  [--rpc https://api.avax.network/ext/bc/C/rpc] \
  [--run v12a]
```

Without `--rpc`, `banq-mcp` uses the same built-in provider ring as `banq` (`mainnet`: [1] and [2]). `--rpc` is repeatable and replaces the entire built-in ring; pass it multiple times (or use comma-separated URLs) to specify multiple endpoints. stdout carries JSON-RPC frames only; diagnostics go to stderr.

[1]: https://avalanche.publicnode.com
[2]: https://api.avax.network/ext/bc/C/rpc

### OpenCode integration

🔌 Add a `banq` entry under `mcp.servers` in `opencode.jsonc` (project or `~/.config/opencode/opencode.jsonc` for global use):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "banq": {
        "type": "local",
        "command": [
          "banq-mcp",
          "--mainnet",
          "--rpc",
          "https://avalanche.publicnode.com",
          "--rpc",
          "https://api.avax.network/ext/bc/C/rpc"
        ]
      }
    }
  }
}
```

Or add it with the CLI:

```sh
opencode mcp add banq --global -- banq-mcp --mainnet
opencode mcp list
```

OpenCode connects automatically and exposes the tools under the `banq` server (for example `banq_get_position`, or `tools.banq.get_position` in Code Mode).

### Installing the banq skill

`banq-mcp` embeds the `banq` harness skill (`skills/banq/SKILL.md`) in the released binary. The server delivers the markdown read-only; it never writes to your harness or config directories. The installed skill file is optional for non-MCP use.

Install it into OpenCode from the binary:

```sh
mkdir -p ~/.config/opencode/skills/banq
banq-mcp --print-skill banq > ~/.config/opencode/skills/banq/SKILL.md
```

`--print-skill [name]` writes raw `SKILL.md` bytes to stdout and exits before loading config or RPC (default skill: `banq`). `--list-skills` prints `name<TAB>version<TAB>description` to stderr for diagnostics. Both flags exit without serving.

An agent with file tools can also install it from the MCP tool by calling `get_skill` and saving the returned `content` to `~/.config/opencode/skills/banq/SKILL.md` (`install_paths` lists OpenCode, Claude, and generic agent paths). Hosts with MCP resource support can read the skill directly:

- `banq://skills` — JSON index with `name`, `description`, `uri`, `version`, `sha256`
- `banq://skills/banq/SKILL.md` — raw markdown

Compare the installed copy's SHA-256 with `get_skill`/index `sha256` (or `server_version`) to detect a stale skill after upgrading the binary.

### Other AI harnesses

Any MCP host that can spawn a local stdio server works. Use the binary path and explicit network flag:

```json
{
  "mcpServers": {
    "banq": {
      "command": "banq-mcp",
      "args": [
        "--mainnet",
        "--rpc",
        "https://avalanche.publicnode.com",
        "--rpc",
        "https://api.avax.network/ext/bc/C/rpc"
      ]
    }
  }
}
```

Use `--testnet` for Fuji. Do **not** add `PRIVATE_KEY` to the server's environment block: the MCP server never needs it and cannot sign.

## Development

Config lives in YAML (`yml/banq.mainnet.yaml` / `yml/banq.testnet.yaml`, plus gitignored `yml/*.local.yaml` overrides). The CLI, MCP server, and indexing tool load it at runtime; compiled binaries embed the base YAML only. `cfg/generate.ts` remains available for generating `.env/banq.{net}.env` artifacts (used by the test suite via `--env`).

### Run

```sh
npm run banq
# or:
deno run -A ./banq-cli/cli-main.ts
```

### Test

```sh
npm test
```

### Lint

```sh
deno lint
```

### Format

```sh
deno fmt
```

### Help

```sh
deno help
```

## Copyright

© 2025 [Moorhead LLC](#)
