> Lend and borrow XPOW & APOW tokens; see also [xpowermine.com]! ⛏️⚡️

[xpowermine.com]: https://www.xpowermine.com

## Installation

💾 Copy `banq.x86_64-*.run` (or `*.exe`) to an installation folder:

```sh
[sudo] cp ./Downloads/banq.x86_64-linux.run /usr/local/bin/banq
```

The same binary serves both networks; pass `--mainnet` (default) or `--testnet`.

🏦 Mark `banq` as an executable: on Linux (et al.)

```sh
[sudo] chmod +x /usr/local/bin/banq
```

🤖 Copy `banq-mcp.x86_64-*.run` (or `*.exe`) to an installation folder:

```sh
[sudo] cp ./Downloads/banq-mcp.x86_64-linux.run /usr/local/bin/banq-mcp
```

🏦 Mark `banq-mcp` as an executable: on Linux (et al.)

```sh
[sudo] chmod +x /usr/local/bin/banq-mcp
```

The same binary serves both networks; it defaults to mainnet, and `--mainnet` or `--testnet` can be passed at startup.

🏗️ Copy `banq-idx.x86_64-*.run` (or `*.exe`) to an installation folder:

```sh
[sudo] cp ./Downloads/banq-idx.x86_64-linux.run /usr/local/bin/banq-idx
```

🏦 Mark `banq-idx` as an executable: on Linux (et al.)

```sh
[sudo] chmod +x /usr/local/bin/banq-idx
```

The same binary serves both networks; it defaults to mainnet, and `--mainnet`, `--testnet`, `--network mainnet|testnet`, or `BANQ_IDX_NETWORK=mainnet|testnet` can be used.

## Usage

🔑 Define the private-key of your user account: optional

```sh
export PRIVATE_KEY=0x... # required -- unless the Ledger HW is used
```

🌐 Define the URL of an Avalanche RPC provider: optional

```sh
export PROVIDER_URL=https://avalanche.publicnode.com,https://api.avax.network/ext/bc/C/rpc # default (mainnet)
```

> **RPC override:** `PROVIDER_URL` accepts a comma-separated list. Passing
> `--provider-url` (or `--rpc` to `banq-mcp`) replaces the entire built-in ring;
> include every endpoint you want to keep.

🏦 Invoke the `banq` command-line interface:

```sh
banq --help
```

```sh
banq <command> <argument(s)> [--option(s)]
```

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

### Position Reindexing

🎡 Reindex supplied or borrowed tokens: in `pool=P000`

```sh
banq reindex APOW --mode=supply [--pool=P000] [-Y|--broadcast]
banq reindex XPOW --mode=borrow [--pool=P000] [-Y|--broadcast]
```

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

🔐 Show authorization matrix, roles, members, targets, hierarchy, delays, and logs:

```sh
banq acma [show|roles|members|targets|hierarchy|delays|logs] [-Y|--broadcast]
```

### XPOW Mining & Minting

⛏️ Mine and mint `XPOW` tokens: initialize once per hour, then mine and pipe to mint

```sh
banq xpow-init [-Y|--broadcast]
banq xpow-mine [-Y|--broadcast] -Pj --pow-level=8 | nc 127.0.0.1 8765
```

```sh
nc -l 8765 | banq xpow-mint [-Y|--broadcast] -Pj [--batch-size=1] # nc: netcat; ingests hashes
```

### APOW Claiming

🎁 Claim `APOW` tokens: for single or multiple NFTs

```sh
banq apow-claim APOW --nft-id=202500 [-Y|--broadcast]
banq apow-claim-batch APOW --nft-id=202500,202503 [-Y|--broadcast]
```

## Indexing Tool (`banq-idx`)

🏗️ `banq-idx` is the standalone indexing diagnostics and operations CLI. It shares the signer-free indexing library with `banq` and `banq-mcp` and is the only binary allowed to persist index cache state; the CLI and MCP server remain read-only for filesystem state. All three binaries are included in the same release.

```sh
banq-idx --mainnet status --json
banq-idx --mainnet doctor --json
banq-idx --mainnet roles --pool P000 --json
banq-idx --mainnet holders APOW --mode supply --pool P000 --json
banq-idx --mainnet events --pool P000 --type pool.supply --from-block 0 --to-block 200 --json
```

- `status` — read-only network/provider/cache inventory.
- `doctor` — active config/provider/contract/cache checks; exits non-zero on failure.
- `roles` — ACMA scan/reconstruction and cache refresh (sole cache writer); supports `--acma`, `--from-block`, `--to-block`, `--max-blocks`, `--no-cache`.
- `holders` — runs the one-shot holder index and reports snapshot metadata/coverage/rows; supports `--pool`, `--wrapped`, `--limit`, `--page`.
- `events` — fixed-range diagnostic event scan including enriched events and scan metadata; cursor pagination remains part of MCP `get_events`.

The ACMA cache uses the platform cache path (`$XDG_CACHE_HOME/banq-cli/acma` or equivalent) with atomic `${chainId}-${acma}.json` files. Run one cache-refreshing `banq-idx` process at a time. A separate `banq-idx` process sees disk cache and RPC only, not live in-memory indexes inside a running `banq-mcp`.

## MCP Server (Read-only)

🤖 `banq-mcp` is a read-only Model Context Protocol server for AI harnesses. It exposes fifteen tools over stdio — pools, positions, health, rates, caps, oracle quotes, PoW difficulty, ACMA roles, vault/wrapper state, pool configuration, historical events, bundled skill delivery (`get_skill`) — and owns no wallet or key. It is a separate binary; there is no `banq mcp` subcommand.

🔎 Check the tool catalogue (written to stderr, then exits):

```sh
banq-mcp --list-tools
```

📦 Install the bundled banq skill (raw SKILL.md to stdout):

```sh
mkdir -p ~/.config/opencode/skills/banq
banq-mcp --print-skill banq > ~/.config/opencode/skills/banq/SKILL.md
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

## Copyright

© 2025 [Moorhead LLC](#)
