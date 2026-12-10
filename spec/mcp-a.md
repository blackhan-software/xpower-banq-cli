# MCP-A — Read-only

> **Status:** proposed · **Requires:** — · **Unlocks:** B
> **Authority delta:** none — the process cannot construct or sign a transaction.

The first release. Read-only tools over the deployed protocol, served from a
local stdio **binary** that owns no key and no write capability. This spec is the
base all later options build on: it defines the `banq-mcp` entry point, the
provider factory, the tool envelope, and the stdout discipline. The current
implementation exposes fifteen read tools; the fifteenth, `get_skill`, and its
bundled-skill resources are specified in [`spec/mcp-skill.md`](./mcp-skill.md).

---

## 1. Goal and non-goals

**Goal.** A locally run agent can answer, against mainnet or testnet:

- which pools exist, what they pair, where their caps and oracles are;
- what a user's supply/borrow position and health factor are;
- what the current supply/borrow rates and utilization are;
- how much cap headroom remains;
- what the oracle quotes and how fresh they are;
- what PoW difficulty gates supply/borrow/liquidate;
- which ACMA roles exist and who holds them.

**Non-goals.** No simulation of writes, no calldata, no plan, no signature, no
transaction. `_call` is read-only by construction: everything uses `eth_call`
or `eth_getLogs` (roles) and never `eth_sendRawTransaction`.

---

## 2. Threat-model delta

New authority: none. New failure modes:

| Mode | Consequence | Control |
|---|---|---|
| Prompt injection into tool args | Agent reads a different user/pool than intended | Semantic args, validated against the registry; never accept an arbitrary contract address where a name is possible |
| Prompt injection into returned strings | On-chain `symbol()`/names are attacker-controlled | Resolve symbols from the registry; sanitize and size-bound strings before returning |
| RPC abuse | A hosted/agent-loop caller hammers the provider | Request budget + per-tool timeout; reuse `provider-pool` failover |
| Data staleness presented as truth | Agent acts on an old quote | Always return the quote timestamp and a `fresh`/`stale` flag; never round it away |
| stdout contamination | Client fails to parse JSON-RPC | Dedicated logging to stderr; stdout purity test |

No key exists, so exfiltration, approval abuse, and calldata substitution are
out of scope for this spec.

---

## 3. Architecture

```
┌──────────────────────┐        stdio (JSON-RPC 2.0)        ┌─────────────────────────┐
│  MCP host            │◄──────────────────────────────────►│  banq-mcp               │
│  (Claude, Cursor,    │   initialize / tools/list / call   │                         │
│   VS Code, Codex)    │                                    │  ┌───────────────────┐  │
└──────────────────────┘                                    │  │ read tools        │  │
                                                            │  │ pools, positions, │  │
                                                            │  │ health, rates,    │  │
                                                            │  │ caps, oracle, pow │  │
                                                            │  └─────────┬─────────┘  │
                                                            │            │            │
                                                            │  ┌─────────▼─────────┐  │
                                                            │  │ registry (env/    │  │
                                                            │  │ registry.ts)      │  │
                                                            │  └─────────┬─────────┘  │
                                                            │            │            │
                                                            │  ┌─────────▼─────────┐  │
                                                            │  │ provider factory  │  │
                                                            │  │ (provider-pool)   │  │
                                                            │  └─────────┬─────────┘  │
                                                            └────────────┼────────────┘
                                                                         │ eth_call / eth_getLogs
                                                                 ┌───────▼────────┐
                                                                 │ Avalanche      │
                                                                 │ C-Chain (43114)│
                                                                 └────────────────┘

Trust boundary: the box around `banq-mcp`. There is no wallet module inside it
and no key anywhere in the process. The printer, spinner, and help machinery live
in the `banq` binary and are not linked here, so nothing can write to stdout by
accident. The only secret in the whole setup is the optional RPC credential,
which is a cost secret, not a fund secret.
```

## 4. Sequence

```
Host                 banq-mcp                Registry          RPC
 │  initialize          │                       │               │
 │─────────────────────►│                       │               │
 │◄─────────────────────┤ capabilities          │               │
 │  tools/list          │                       │               │
 │─────────────────────►│                       │               │
 │◄─────────────────────┤ 15 tools + schemas    │               │
 │  tools/call          │                       │               │
 │  get_position        │                       │               │
 │─────────────────────►│  discover(chain,run)  │               │
 │                      │──────────────────────►│               │
 │                      │◄──────────────────────┤ tokens,oracles│
 │                      │  poolOf(...)          │               │
 │                      │───────────────────────┼──────────────►│
 │                      │◄──────────────────────┼───────────────┤
 │                      │  healthOf/supplyOf/…  │               │
 │                      │───────────────────────┼──────────────►│
 │◄─────────────────────┤  structured result    │               │
```

Registry discovery is memoized per `(chainId, run)`; a single `tools/call` may
issue several `eth_call`s in parallel, as `health-of-user.ts` already does.

---

## 5. Command surface

```sh
banq-mcp                      # stdio; network must be explicit
banq-mcp --mainnet            # explicit network
banq-mcp --testnet
banq-mcp --rpc https://…      # replace the provider ring (repeatable)
banq-mcp --run v12a           # contract run (default: config)
banq-mcp --list-tools         # print the catalogue to stderr, then exit (debug)
```

Network selection is **explicit**: `--mainnet` or `--testnet` is required, or
`BANQ_MCP_NETWORK` is set. Do not infer silently from `.env` presence — the
CLI's local and CI env-file sets differ, and a wrong-network read is confusing
rather than dangerous, but still wrong.

Host configuration (no secrets beyond the RPC URL):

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

There is no `banq mcp` subcommand to point at. The host spawns the binary
directly, which also means the host controls its environment: do not set
`PRIVATE_KEY` in the block above.

---

## 6. Module layout

```
banq-mcp/mcp-main.ts             `banq-mcp` entry: parse flags, build context, serve
banq-mcp/mcp-server.ts           transport adapter (stdio now; http in D)
banq-mcp/mcp-context.ts          { chainId, run, provider, registry }
banq-mcp-cmd/index.ts      register all read tools
banq-mcp-cmd/types.ts      shared types and re-exported context/output types
banq-mcp-cmd/tool/         shared helpers: contracts, pool/resolution,
                           token metadata, amounts/caps, market snapshot
banq-mcp-cmd/list-pools.ts         list_pools
banq-mcp-cmd/get-pool.ts           get_pool
banq-mcp-cmd/get-position.ts       get_position
banq-mcp-cmd/get-health.ts         get_health
banq-mcp-cmd/get-holders.ts        get_holders
banq-mcp-cmd/get-rates.ts          get_rates
banq-mcp-cmd/get-caps.ts           get_caps
banq-mcp-cmd/get-oracle.ts         get_oracle
banq-mcp-cmd/get-pow-difficulty.ts get_pow_difficulty
banq-mcp-cmd/list-roles.ts         list_roles
banq-mcp-cmd/get-vault.ts          get_vault
banq-mcp-cmd/get-pool-config.ts    get_pool_config
banq-mcp-cmd/tool/schema.ts           reusable JSON-schema fragments
function/provider.ts             provider-only factory (new)
banq-mcp/mcp-context.test.ts     fixture provider + fake registry
banq-mcp-cmd/*.test.ts           in-memory transport, one test per tool
test/mcp/stdout.test.ts          spawn dist/banq-mcp-*, assert stdout is JSON-RPC
test/mcp/boundary.test.ts        walk banq-mcp/mcp-main.ts's import graph; assert no wallet
```

Build and wiring:

- `banq-mcp/mcp-main.ts` is a new entry point. It imports `banq-mcp/**`,
  `banq-cli-cmd/intent/**` (once B lands), `function/provider.ts`, `env/`, `cfg/`, and
  `arg/` — and imports **no signer**: not `banq-cli/cli-router.ts`,
  `banq-cli/cli-help.ts`, `banq-cli/cli-main.ts`, `wallet/index.ts`,
  `wallet/pk-wallet.ts`, or `wallet/hw-ledger-wallet.ts`. It does reach
  `wallet/provider-pool.ts` through `function/provider.ts`; that file imports only
  `ethers`, and the boundary test allowlists it by name.
- `deno.json` gains `build-banq-mcp-{os}-{arch}-{network}` tasks mirroring the
  existing six targets, emitting `dist/banq-mcp-{network}.{arch}-{os}.{run|exe}`
  with `--allow-env --allow-net --allow-read` and no `ffi`/`sys`/`write`.
- `banq-cli/cli-router.ts` and `banq-cli/cli-main.ts` are **unchanged**: no lazy
  entry, no `--list-commands` row. `banq --help` gains one static line pointing
  at `banq-mcp`.
- `banq-completion.bash` is **unchanged**: there is no subcommand to complete.

`function/provider.ts`:

```ts
import { ProviderPool } from "../wallet/provider-pool.ts";
import { ethers } from "ethers";

/** Provider-only access. Never constructs a signer. */
export function provider(urls: string[]): ethers.Provider {
  return new ethers.JsonRpcProvider(urls[0]); // or a ProviderPool-backed adapter
}
```

The exact adapter depends on whether ethers' `JsonRpcProvider` can be backed by
`ProviderPool`; if not, expose `pool.send()` and a thin `AbstractProvider`
subclass. Either way, no `Wallet`.

---

## 7. Tool catalogue

All tools carry `readOnlyHint: true`, `idempotentHint: true`, and
`openWorldHint: false`. Arguments are semantic. `get_skill` (the fifteenth tool)
is specified in [`spec/mcp-skill.md`](./mcp-skill.md).

| Tool | Arguments | Returns | Backing call |
|---|---|---|---|
| `list_pools` | — | `[{ pool, tokens[], oracle, caps }]` | `env/registry.ts` + `pool.tokens()`, `pool.oracle()` |
| `get_pool` | `pool` | caps, utilization, rate summary | `poolOf`, `tool/rates.ts` |
| `get_position` | `user`, `pool?` | per-token principal (`balanceOf`), total (`totalOf`), lock state (`lockStateAt`, user + pool), wrapped shares/assets | `positionOf`, `balanceOf`, `totalOf`, `lockStateAt`, `wrapperOf` |
| `get_health` | `user`, `pool?` | `wnav_supply`, `wnav_borrow`, ratio, `healthy` | `Pool.healthOf(user)` |
| `get_rates` | `pool?`, `token?` | supply/borrow rate + utilization | `Position.model()`, `tool/rates.ts` |
| `get_caps` | `pool?`, `token?`, `user?` | pool caps, used/headroom; with `user`, remaining mint room (`capSupplyOf`/`capBorrowOf`) | Pool cap getters |
| `get_oracle` | `oracle` or `pool`, `source?`, `target?` | oracle quote/bid/ask/mid/spread, feed quote + `getCumulative` timestamp/delta, fresh/stale, retwap sample, `LIMIT_ID`/`refreshDifficulty`, `partial` | `Oracle.getQuote/minQuote/maxQuote`, `getFeed`, feed `getQuotes`/`getCumulative`, `limitedOf` |
| `get_pow_difficulty` | `pool`, `mode`, `token?`, `amount` (supply/borrow), `partial_exp?` (liquidate) | difficulty, current cached `blockHash` | `supply/borrow/liquidateDifficultyOf`, `pool.blockHash()` |
| `list_roles` | `pool?` | roles, members, targets, delays, indexing/coverage status | `tool/acma-show.ts`; background `RoleIndex` |
| `get_vault` | `pool?`, `token?` | vault totals/util/shares, fees, POL (`pol`/`polFetchable`/`polFetched`) and wrapper totals | `vaultOf`, vault ERC-4626/getters, `wrapperOf` |
| `get_pool_config` | `pool` | addresses (positions/vault/wrapper), weights/LTV, lock bonus/malus, supply/borrow rate models | `supplyOf`/`borrowOf`/`vaultOf`/`wrapperOf`, `weightOf`, `parameterOf`/`paramOf`, `model()` |

Example schema (`get_position`):

```json
{
  "name": "get_position",
  "description": "Supply and borrow balances (principal and interest-accrued totals) for a user, per token, with lock state and wrapped shares.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "user": { "type": "string", "pattern": "^0x[0-9a-fA-F]{40}$" },
      "pool": { "type": "string", "pattern": "^P00[0-6]$" }
    },
    "required": ["user"],
    "additionalProperties": false
  },
  "annotations": { "readOnlyHint": true, "idempotentHint": true }
}
```

Result envelope (all tools):

```json
{
  "content": [{ "type": "text", "text": "…human summary…" }],
  "structuredContent": { "…": "machine result" },
  "isError": false
}
```

Rules:

- Amounts are decimal strings plus a raw integer string; never JS numbers.
- Every timestamp is ISO-8601 UTC.
- Every quote/rate carries the block number it was read at.
- Missing data is an explicit `null` with a `reason`, not a zero.

---

## 8. Data and call paths

- **Registry**: `discover(provider, run)` from `env/registry.ts`, memoized per
  `(chainId, run)`. Tokens/oracles/ACMA are discovered from pools, not env; the
  `0x…` addresses stay `bigint` internally and hex only at the ethers boundary.
- **Provider**: `provider-pool` ring from `provider.urls`; sticky endpoint, 60s
  cooldown, circular rotation, log-incapable cooldown. The MCP server must not
  open a second independent ring. Built-in mainnet defaults are
  `https://avalanche.publicnode.com` and
  `https://api.avax.network/ext/bc/C/rpc` from `yml/banq.mainnet.yaml`; an
  explicit `--rpc` replaces the entire ring (repeatable or comma-separated).
- **Parallelism**: `get_position` fans out over `pool.tokens()` exactly as
  `health-of-user.ts` does, with `Promise.all`.
- **Caching**: registry and confirmed event-log chunks only. Do **not** cache
  market data; a stale rate is worse than a slow one. Cache `blockHash()` for
  at most one block. Event chunks are bounded, process-local, finalized-only
  (12-block confirmation margin), cleared on reorg, and never persisted; default
  `get_events` queries still scan the moving head/confirmation tail and are not
  idempotent across head advances.
- **Historical/aggregate data** belongs to `banq-srv`, not here. `banq-srv`
  exposes `daily_average.json`, `daily_ohlc.json`, and position endpoints; it has
  no live pool state. Do not add a dependency on it in Phase A.

---

## 9. stdout/stderr and process discipline

This is not a mode to switch off. The binary has no second output path.

- stdout: JSON-RPC frames only, one per line, unbuffered. It is the process's
  only use of stdout.
- stderr: diagnostics, including the startup line and per-call timing.
- The spinner, the `--json` formatter, the help renderer, and `console_log` live
  in the `banq` binary and are not linked. There is nothing to suppress and no
  `--no-progress` flag to remember.
- No `--version`/`--help`/`--list-tools` on stdout: all three print to stderr and
  exit without serving. A host never passes them; a human debugging does.
- Never write a BOM or a banner. The first byte on stdout is the `{` of the
  first frame the host requested.
- Handle `SIGINT`/`SIGTERM` and stdin EOF: flush, destroy the provider ring, exit
  0. A host that closes stdin must not leave an orphan.
- Any new logging helper goes in `banq-mcp/mcp-log.ts` and writes to stderr. Do
  not reuse a helper from `banq-cli/`, where stdout is assumed to be free.

---

## 10. Errors, timeouts, limits

| Case | Response |
|---|---|
| Unknown pool/token | `isError: true`, message naming the valid values |
| RPC failure after all rotations | `isError: true`, `reason: "rpc_unavailable"` |
| Call revert (e.g. bad user) | `isError: true`, decoded revert reason via `tool/revert-reason.ts` if applicable |
| Timeout | Per-tool 15s; `isError: true`, `reason: "timeout"` |
| Oversized result | Cap list results (e.g. `list_pools` ≤ 7; roles ≤ 256) and say so |
| Concurrency | Serialize registry discovery; allow parallel calls afterwards |

A read tool must never hang the host. If a provider is wedged, return the error
and let `provider-pool` cool it down for the next call.

---

## 11. Security controls

1. **No signer import** — `test/mcp/boundary.test.ts` walks the import graph of
   `banq-mcp/mcp-main.ts` and `banq-mcp/**`, and fails on `wallet/index.ts`,
   `wallet/pk-wallet.ts`, `wallet/hw-ledger-wallet.ts`. `wallet/provider-pool.ts`
   is the single allowlisted file under `wallet/`: it imports only `ethers` and
   constructs no signer.
2. **No raw calldata** — no argument is hex calldata; addresses are validated
   against `0x[0-9a-fA-F]{40}`.
3. **Registry-first resolution** — token symbols and pool names resolve through
   `env/registry.ts`; never trust a symbol to pick a contract.
4. **String hygiene** — strip control characters from `symbol()`/`name()` before
   returning; cap length at 64.
5. **No write capability** — the `banq-mcp` build grants
   `--allow-env --allow-net --allow-read` and nothing else: no `--allow-write`,
   no `--allow-run`, no `--allow-ffi`. Phase A adds no new permission flag to any
   binary.
6. **No baked key** — release builds run `cfg/generate.ts --no-local`, and CI
   asserts the generated env contains no `PRIVATE_KEY`, so the compiled binary
   cannot carry one.
7. **Read-only annotation** — `readOnlyHint: true` on all tools, but treat it as
   a hint, not a control.

---

## 12. Tests and acceptance criteria

Unit / integration:

- [ ] `tools/list` returns exactly the fifteen tools, each with a valid schema.
- [ ] Each tool returns a valid envelope against a fixture provider.
- [ ] `get_health` matches `banq health-of` output for three fixed users.
- [ ] `get_pool`/`get_rates` match `banq rates-of` for all seven pools.
- [ ] `get_caps` equals `capSupply`/`capBorrow` for all pools and `capSupplyOf`/`capBorrowOf` with a user.
- [ ] `get_vault` and `get_pool_config` cover vault/POL/wrapper and weights/params/models; version aliases match the selected run.
- [ ] `get_pow_difficulty` equals the three `*DifficultyOf` getters.
- [ ] `list_roles` reconstructs the same state as `banq acma show`.
- [ ] Unknown pool/token yields `isError`, not a crash.
- [ ] Provider failure yields `rpc_unavailable` after cooldowns.
- [ ] stdout is pure JSON-RPC: spawn `dist/banq-mcp-*` — the compiled artifact,
      not `deno run` — send `initialize`, parse every line, assert zero non-JSON
      lines. Skips when `dist/` is absent; CI always builds before testing.
- [ ] Closing stdin exits 0 within 2s.
- [ ] `deno info banq-mcp/mcp-main.ts` lists none of `wallet/index.ts`,
      `wallet/pk-wallet.ts`, `wallet/hw-ledger-wallet.ts`, `banq-cli/cli-router.ts`, or
      any help/printer module; `wallet/provider-pool.ts` is the only `wallet/`
      file in the graph.
- [ ] Boundary test passes.
- [ ] The purity test runs against a release build in CI, so a stray
      `console.log` added to a shared helper fails the build rather than the
      user's session.

Manual:

- [ ] Add the config block to Claude Desktop and Cursor; both list and call tools.
- [ ] A prompt-injection probe in a token `symbol()` does not alter tool args.

---

## 13. Rollout and stop criteria

Ship when the tests above pass on mainnet and at least two hosts render the
tools.

**Stop here if** a local agent can answer position, health, rate, cap, oracle,
and PoW questions and you do not want it to act. This is a complete, zero-risk
product.

Open questions:

- Official `npm:` MCP SDK vs a Deno-native implementation vs a hand-rolled
  JSON-RPC loop. Spike `deno compile` across all six targets first, and check
  that the SDK does not pull `node:` modules that need `--allow-ffi`.
- Whether `banq-mcp` can drop `--allow-env` entirely by routing the baked
  configuration through a generated module instead of `Deno.env`. If it can, the
  MCP process becomes unable to read `PRIVATE_KEY` even when the parent
  environment has one, and the invariant stops depending on the host's config
  hygiene. Cost: `BANQ_MCP_NETWORK` would have to become an explicit flag.
- Whether `list_roles` should stay read-only forever or be dropped: it exposes
  governance structure to a model. Keep it, but sanitize.
- Whether to expose `Resources` for the pool registry in addition to tools.

## Implementation notes (as built)

Decisions taken during the first implementation, with the contract probes that
justified them (P000, v12a, mainnet):

- **SDK.** `@modelcontextprotocol/sdk@1.32.1` pinned in `package.json` plus a
  matching `zod@3.25.76`. `deno compile` produces a working stdio binary with
  pure JSON-RPC stdout. The SDK's subpath `types` map points at `.js` files, so
  `banq-mcp/mcp-sdk.ts` takes types from the extensionless specifier and values
  from the `.js` specifier.
- **One binary, both networks.** The build embeds the base YAML files with
  `--include yml/banq.{mainnet,testnet}.yaml`; `--mainnet`/`--testnet` select
  one at startup. No `.local` overlay is embedded, and the provider chain id is
  verified before serving. `dist/banq-mcp.{arch}-{os}.{run|exe}` has no network
  suffix.
- **`get_caps`** uses the pool-level getters `capSupply(address)` /
  `capBorrow(address)`; with a `user`, it adds `capSupplyOf` / `capBorrowOf`
  (the user's remaining mint room under the beta-shaped position cap). `get_position`
  keeps `balanceOf` as principal and adds `totalOf`, `lockStateAt` and wrapped
  shares/assets. New `get_vault` / `get_pool_config` expose vault fees/POL/wrapper
  state and pool configuration, and dynamic governance values are never
  cached.
- **`get_pow_difficulty`** gained `token` and `amount`: the getter is
  amount-sensitive (mainnet P000: `amount=0 → 18`, `1e18 → 0`). Omitting
  `token` returns every token in the pool. `amount` is required and must be
  positive for `supply`/`borrow`: fractional amounts below 1 require PoW that
  increases as the amount shrinks, amounts >= 1 require 0, and `0`/omission
  are rejected as `invalid_argument`. `liquidate` ignores `amount` and uses
  `partial_exp`.
- **`get_oracle`** cannot return a packed mid/spread from `getQuote` — it
  returns a quote amount; from v12a feed `getQuotes` values are scaled by `1e18`
  and normalized before display. The tool returns a 1-unit quote plus
  `minQuote`/`maxQuote` (bid/ask), a derived mid and `spread_bps`, the oracle
  `fresh`/`stale` flags, and feed metadata. `fresh`/`stale` are independent
  oracle contract predicates (top-level fresh = all directions fresh,
  top-level stale = any direction stale, partial = null), so fresh=false with
  stale=false is valid; `feed_fresh`/`feed_stale` separately compare feed age
  against `oracle.limit_s`, and the retwap sample is diagnostic only. It reads the feed's real surface
  (`getQuotes(1 unit)`, `getCumulative()[1]` timestamp, `getFeed` delta) with
  `latestRoundData()` only as a fallback, plus the oracle retwap sample via
  `limitedOf(retwap_key)`, `LIMIT_ID` and `refreshDifficulty()`. When neither
  timestamp path succeeds the feed result is `updated_at: null` with
  `reason: "timestamp_unavailable"`. A single reverting direction yields
  `partial: true` and structured `errors[]` (e.g. `MissingQuote`); if all
  directions revert the tool returns `isError: true`.
- **`get_rates`** reads live utilization from `pool.vaultOf(token).util()` and
  the model from `position.model()`. `tool/utils.ts` is not used: it scans the
  last 500k blocks of `Reindex` logs and is incompatible with a request-scoped
  read tool. Unknown tokens name the valid symbols for the queried pool set.
- **`get_pool`** does not include a PoW difficulty: difficulty is a function of
  mode, token and amount (`get_pow_difficulty` exposes those inputs), so a
  single pool-level value would be misleading.
- **`list_roles`** is served from a background `RoleIndex` snapshot. Startup
  never waits for indexing: if no snapshot is ready the result is explicitly
  `status: "indexing"` with `roles: null`/`targets: null`; partial coverage is
  flagged. The indexer seeds from the existing `banq acma` cache when present
  (read-only), catches up to head in background chunks, resolves the deploy
  block and backfills older history, then refreshes the delta periodically.
  `from_block`/`to_block`/`window` are view filters over already-indexed
  coverage and never trigger a synchronous replay. The server still works when
  `banq acma` has never been run; it bootstraps from scratch in the background.
  Deploy-block lookup failures retain `last_error` and retry with backoff;
  `list_roles` reports `deploy_block_unknown` rather than an unexplained
  `partial_coverage`, with distinct reasons for unindexed requested ranges and
  incomplete backfill. Response rows are capped at 256 roles/members/targets/
  functions and `limits`/`truncated` make any cap explicit. Because the default
  binary keeps `--allow-read` and no `--allow-write`, the MCP index is
  in-memory and does not write a cache.
- **Errors.** Provider exhaustion maps to `reason: "rpc_unavailable"`,
  deadlines to `"timeout"`, and contract reverts to `"revert"` with decoded
  custom errors where the ABI provides them. Raw ethers payloads are clipped
  and never embedded wholesale in tool results.
- **Boundary.** The graph walk exposed a type-only import of `BanqArgs` in
  `arg/opt-provider-url.ts`, which pulled `banq-cli/cli-router.ts` (and its statically
  analyzable dynamic command imports) into the MCP graph. The option now takes
  a structural `{ provider_url?: string }`, and only
  `wallet/provider-pool.ts` remains from `wallet/`.
