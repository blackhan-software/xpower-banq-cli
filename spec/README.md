# MCP: Implementation Specs

> **Status:** proposed. These specs define an MCP server shipped *in the
> `banq-cli` repository* as its own `banq-mcp` binary, one spec per architecture
> option. They are meant to be implemented in order and may be stopped at any
> letter.

The MCP server is **the agent's toolbelt, not its signer**. Every spec below is
written to preserve one invariant:

> No signing secret is ever present in the MCP process, the model's context, or
> the client's configuration.

A repository boundary cannot enforce that invariant; a **binary** boundary can.
That shape is fixed first, so the option specs only state deltas. Each spec
carries an explicit **authority delta** — the capability the process gains when
the spec lands. A read-only server gains none.

## One source, separate binaries

`banq-cli` builds more than one executable from one tree. They share
`banq-cli-cmd/tool/`, `env/`, `function/`, `pow/`, `cfg/`, `constant/`, and `arg/`,
but never share an entry point:

| Binary | Entry point | Links | Deno permissions | Targets |
|---|---|---|---|---|
| `banq` | `banq-cli/cli-main.ts` | printer, spinner, wallet | `env ffi net read sys` | 6 |
| `banq-mcp` | `banq-mcp/mcp-main.ts` | server, tools — no printer, no wallet | `env net read` | 6 |
| `banq-owl` | `banq-cli/owl-main.ts` | loop, signer, state | `env net read write` | linux ×2 |

Why three binaries instead of one subcommand:

- **stdout purity is a build property.** `banq` owns stdout for humans —
  spinners, `--json`, help. `banq-mcp` never links that machinery, so no stray
  `console.log` in a shared helper can corrupt a JSON-RPC frame. As a
  subcommand, purity would be a test; as a separate entry point, it is a fact.
- **Permissions do not accumulate.** `--allow-ffi` exists for Ledger;
  `--allow-write` exists for `banq-owl`'s state directory. A process an agent
  spawns should have neither, and the CLI every user installs should not gain
  `--allow-write` because an unrelated feature needed it.
- **The signer is unreachable, not merely unused.** `banq-mcp` links no signer
  module in A–D — `wallet/index.ts`, `pk-wallet.ts`, and `hw-ledger-wallet.ts`
  are outside its graph, and only the provider ring (`provider-pool.ts`) is
  reachable — so "no key in the process" follows from the import graph. A test
  enforces it; the build makes it true.
- **The daemon has a clock, not a request.** `banq` acts on a human prompt,
  `banq-mcp` on an agent turn; `banq-owl` acts on new heads — it watches
  positions, liquidates what simulation says is profitable, defends its own
  book, and rebalances when the band breaks. Its PoW nonce
  (`hash(blockHash, tx.origin, msg.data)`) dies with the block, so no turn-based
  caller can compete with a process that mines the moment the head lands.

There is deliberately **no `banq mcp` subcommand**. Two surfaces would mean two
code paths to keep honest, and one documented surface that is not the hardened
one. `banq --help` prints a fixed line pointing at `banq-mcp`; discoverability
costs one line rather than an alias.

## Why this repository

Verified against the current tree:

| Concern | Fact |
|---|---|
| Dependency weight | `banq-mcp` is a separate entry point; the MCP SDK is absent from `banq`'s import graph by construction, not by lazy loading. |
| Shared modules | `arg/ cfg/ constant/ env/ etc/ function/ npm/ pow/ wallet/` contain no `console.log`. |
| Protocol logic | `banq-cli-cmd/tool/` already has `pool-of`, `position-of`, `rates`, `token`, `quote-mru`, `call`, `with-retry`, `acma-*`, `pow-tx`. |
| RPC failover | `wallet/provider-pool.ts` (sticky endpoint, 60s cooldown, circular rotation). |
| Release | One tag cuts all three binaries from one commit, so `banq` and `banq-mcp` cannot be built against different ABIs. |
| Permissions | Compiled targets ship `--allow-env --allow-ffi --allow-net --allow-read --allow-sys`; the MCP entry point is built without `ffi`, `sys`, or `write`. |

## The seam between the binaries

The **plan envelope** is the only interface. `banq-mcp` never executes `banq`,
never opens a socket to a signer, and never writes a key. The human runs
`banq tx submit --plan` in their own shell. That is the whole handoff: no shared
environment variable, no pipe, no daemon.

Two binaries released together can still be installed apart, so every plan
carries `schema_version`, `chain_id`, and `run`, and `banq tx submit` refuses a
plan that disagrees with the configuration `banq` loaded. Both binaries report
the same version from one source.

## Shared contract

These rules apply to every spec; the option specs only state deltas.

1. **Two entry points, one source.** `banq-mcp` (`banq-mcp/mcp-main.ts`) is the
   only MCP surface; `banq`'s router gains no `mcp` command.
   `banq-mcp serve` (HTTP) is defined only by [MCP-D](mcp-d.md).
2. **Library below, executable above.** `banq-mcp/` holds the server as an
   importable package; `banq-mcp/mcp-main.ts` parses flags, builds the context,
   and serves. Shared protocol helpers stay in `banq-cli-cmd/tool/`.
3. **Semantic arguments only.** Tools accept pool names (`P000`), token symbols,
   addresses, amounts. No tool accepts calldata, a private key, a mnemonic, a
   keystore, or a signature blob. The one option that handles a signature (C)
   takes it over loopback HTTP and exposes only a `plan_id` over MCP.
4. **stdout is the protocol.** There is no MCP mode to toggle, no verbose path,
   no spinner, no help, and no `--version` on stdout. Diagnostics go to stderr.
5. **Provider-only factory.** `function/provider.ts` wraps
   `wallet/provider-pool.ts` and returns an `ethers.Provider`. Read tools must
   not call `wallet()`, which mints a random key when `with_pk` is set.
6. **Shared provider resolution.** All three entry points use the same
   `provider.urls` ring: built-in defaults come from base YAML (mainnet:
   `https://avalanche.publicnode.com` and
   `https://api.avax.network/ext/bc/C/rpc`), and any explicit override
   (`--rpc` / `--provider-url`) replaces the entire ring rather than appending.
   Networks are explicit (`--mainnet` / `--testnet`, or `BANQ_MCP_NETWORK` for
   `banq-mcp`); never infer from ambient env files.
7. **No signer import.** `test/mcp/boundary.test.ts` walks the import graph
   reachable from `banq-mcp/mcp-main.ts` and fails on `wallet/index.ts`,
   `wallet/pk-wallet.ts`, `wallet/hw-ledger-wallet.ts`. `wallet/provider-pool.ts`
   is a named allowlist entry: it imports only `ethers`. [MCP-E](mcp-e.md) is the
   documented exception and adds its own `signer/session.ts` to the allowlist.
8. **Annotations are hints.** `readOnlyHint`/`destructiveHint` never replace a
   control; enforcement lives in the process shape or on-chain.
9. **Tests use the in-memory transport.** Tool handlers are unit-tested without
   stdio; one smoke test spawns the **compiled** `dist/banq-mcp-*` and asserts
   stdout is pure JSON-RPC.
10. **Each spec is shippable alone.** "Stop here if…" is an acceptance gate, not
    a suggestion.

## Option index

| Spec | Option | Authority delta | Host binary | Adds | Perms delta | Risk |
|---|---|---|---|---|---|---|
| [MCP-A](mcp-a.md) | Read-only | none | `banq-mcp` | 9 read tools | none | none |
| [MCP-B](mcp-b.md) | Prepare-only | builds calldata | `banq-mcp` | `simulate_*`, `prepare_*`, plan store, shared `intent/` core | `--allow-write` only in a disk-store build variant | low |
| [MCP-C](mcp-c.md) | In-chat approval | routes a signing request | `banq-mcp` | approval page, wallet handoff | none (`--allow-net` covers the loopback listener) | low |
| [MCP-D](mcp-d.md) | Hosted + remote signer | signs via remote signer | `banq-mcp serve` | HTTP transport, OAuth, policy, signer adapter | none (inbound and outbound are already `--allow-net`) | high |
| [MCP-E](mcp-e.md) | Safe + session key | signs as a bounded role | `banq-mcp` | Safe/Zodiac adapter | none (`--allow-read` covers the key file) | medium |
| [MCP-F](mcp-f.md) | Keeper daemon | signs in a daemon | `banq-owl` | `banq-owl` binary, alert tools | `--allow-write` on `banq-owl` only; `banq-mcp` unchanged | medium |

## Sequencing

```
A ──► B ──► C          (advisory + human-approved writes)
      │
      ├──► D           (off-chain autonomy; C optional)
      ├──► E           (on-chain autonomy)
      └──► F           (banq-owl daemon; orthogonal)
```

- A → B → C is a genuine progression.
- **D and E are alternatives**, not steps: both reach unattended operation, one
  with a remote signer and one with an on-chain role. Pick based on whether you
  want off-chain policy or on-chain guarantees.
- D can be built directly on B. C only adds the human approval page, and D
  replaces that page with the policy engine plus the signer's confirmation.
- F depends only on the B core (simulate + submit) and does not require C/D/E.

## Where the code goes

| Path | Contents |
|---|---|
| `banq-mcp/mcp-main.ts` | `banq-mcp` entry point and startup config |
| `banq-mcp/mcp-args.ts` | `banq-mcp` flag parsing |
| `banq-mcp/mcp-help.ts` | `banq-mcp` usage text |
| `banq-mcp/` | server, transports, tools, plan store, adapters |
| `banq-cli-cmd/intent/` | shared encode/decode/plan/gas/PoW-job core (B onward) |
| `banq-cli-cmd/owl/` | owl loop, policy, state (F only) |
| `function/provider.ts` | provider-only factory (extracted from `provider-pool`) |
| `contract/` | shared signer-free protocol core (`abi/`, `read/`, `events/`, `scan/`, `acma/`), reused by both binaries |
| `banq-cli-cmd/tool/` | CLI-only helpers (formatting, plotting, write/PoW tx helpers) |
| `function/` | generic utilities shared by both binaries and `contract/` |
| `test/mcp/` | shared in-memory transport, fixtures, boundary, stdout purity |
| `deno.json` | `build-banq-mcp-*` and `build-banq-cli-owl-*` tasks |
| `spec/` | these documents |

## The other repo

`banq-mcp.git` is **not** a second implementation. It is the future
configuration home for the centralized service described in [MCP-D](mcp-d.md)
(deployment manifests, tenant config, signer policy, and the `banq-cli` version
it pins). It carries no code and stays a stub until D is actually built. The
local binaries need no configuration repo at all.

## Conventions

- Filenames `mcp-{a..f}.md`; titles `# MCP-A — Read-only`.
- Binaries are always written `banq-mcp` and `banq-owl`; never `banq mcp`.
  "Keeper" stays the role name in prose; `banq-owl` is the file on disk.
- ASCII diagrams, matching `banq.git/spec/` and the original design note.
- Front-matter: `Status`, `Requires`, `Unlocks`, `Authority delta`.
- Every spec has the same numbered sections 1–13, so the diffs are reviewable.
  C adds a single `3b` for its second transport.
- Markdown is excluded from `deno fmt`, so diagrams are safe.

## References

- MCP specification 2025-11-25 — <https://modelcontextprotocol.io/specification/2025-11-25>
- MCP security best practices — <https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices>
- Aave MCP Server — <https://aave.com/blog/introducing-aave-mcp-server>
- Safe + Zodiac Roles — <https://docs.zodiac.eco/developers/roles/ai-agents>
