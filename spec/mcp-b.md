# MCP-B — Prepare-only

> **Status:** proposed · **Requires:** A · **Unlocks:** C, D, E, F
> **Authority delta:** the process can build and simulate calldata, but holds no
> key and cannot broadcast.

The second release. The agent can now propose a supply, borrow, redeem, settle,
or liquidation, and see the post-state. It still cannot sign. The human (or a
later signer adapter) is the only authority.

---

## 1. Goal and non-goals

**Goal.** Given an intent ("supply 100 USDC to P000"), produce a **plan**:

- the exact target, value, and calldata that would be signed;
- a decoded intent the user can read back;
- expected post-state (health factor, shares, balances);
- gas estimate and a PoW job when the action is gated;
- a plan hash, an expiry, and warnings.

**Non-goals.** No signature, no broadcast, no key import, no arbitrary calldata
input. `prepare_*` is a pure function of chain state plus intent; calling it twice
with the same state yields the same plan hash.

---

## 2. Threat-model delta

New authority: **calldata construction**. The process can now tell a signer what
to sign. That is a real capability even without a key.

| Mode | Example | Control |
|---|---|---|
| Calldata substitution | Model describes a supply but bytes drain an approval | Plan hash over the exact `{to,data,value,chainId}`; the signer recomputes and compares |
| Unlimited approval | `approve(max)` slipped into a plan | Only exact-amount approvals; `prepare_*` refuses max; plan flags an existing infinite allowance |
| Intent/bytes divergence | Decoded intent says USDC, bytes say APOW | Decode the calldata back and assert it equals the intent before issuing the plan |
| Stale plan | Mined nonce or quote expired | `expires_at` + re-simulate at submit; expired plans are rejected, never repaired |
| PoW replay | Nonce mined against an old cached block hash or for a different sender | Store the `blockHash` and `origin` used; re-check both at submit and re-mine on any mismatch |
| Wrong network | Plan built on testnet, submitted on mainnet | `chain_id` inside the hashed envelope |
| Phishing handoff | User signs something they did not see | Plan text and hash travel together; `banq tx submit --plan` prints both before signing |

The key control is that **the plan hash covers the exact bytes**, and the
submission path re-derives it.

---

## 3. Architecture

```
┌────────────┐   prepare_supply    ┌──────────────────────────┐
│   Agent    │────────────────────►│  banq-mcp                │
└─────┬──────┘                     │                          │
      │                            │  intent ──► calldata     │
      │                            │       ──► simulate       │
      │                            │       ──► plan + hash    │
      │◄───────────────────────────┤                          │
      │   plan { id, hash, … }     │  plan store (optional)   │
      │                            └────────────┬─────────────┘
      │ restate plan to user                   │
      ▼                                        │
┌──────────────────────────────────────────────┴───────────────┐
│ Human, outside the agent's trust domain                       │
│                                                               │
│   banq tx submit --plan plan.json                             │
│     • recompute plan hash                                     │
│     • re-simulate against current state                       │
│     • mine PoW if required (re-check blockHash)               │
│     • sign with pk or Ledger                                  │
│     • broadcast                                               │
└───────────────────────────┬───────────────────────────────────┘
                            ▼
                    Avalanche C-Chain
```

The MCP binary and the signing binary are separate programs, and the MCP binary
never invokes the other. The only artifact that crosses is the plan file (or
stdin), and it is content-addressed.

## 4. Sequence

```
Agent              banq-mcp                 Chain          Human
  │ prepare_supply   │                        │              │
  │─────────────────►│  read difficulty/caps  │              │
  │                  │───────────────────────►│              │
  │                  │◄───────────────────────┤              │
  │                  │  eth_call simulate     │              │
  │                  │───────────────────────►│              │
  │                  │◄───────────────────────┤ post-state   │
  │◄─────────────────┤  plan + hash + expiry  │              │
  │                                                                 
  │ present decoded intent + hash ─────────────────────────────►│
  │                                                             │
  │                                       banq tx submit --plan │
  │                                            │  re-simulate  │
  │                                            │──────────────►│
  │                                            │  mine (PoW)   │
  │                                            │  sign         │
  │                                            │  broadcast    │
  │                                            │──────────────►│
  │                                                             │
  │◄────────────── tx hash / receipt (human copies back) ───────│
  │ get_tx_status(tx_hash)                                      │
```

The plan does not depend on a live MCP session; it survives a restart, which is
why the file form matters.

---

## 5. Command surface

```sh
banq-mcp --mainnet --enable-prepare          # expose simulate_*/prepare_*
banq-mcp --mainnet                           # read-only (A) unchanged
banq-mcp --mainnet --plan-dir ~/.local/state/banq/plans  # optional disk store
banq tx submit --plan plan.json               # verify → simulate → mine → sign → send
banq tx submit --plan -                       # read plan from stdin
```

- `--enable-prepare` is required to register the write-side tools. Without it the
  server is exactly A.
- `--plan-dir` is optional. If absent, plans live only in the MCP process memory
  and are returned to the agent; the user saves them. See §9 for the permission
  consequence.
- `banq tx submit` stays in the **`banq` binary**, not in `banq-mcp`. It is a
  subcommand of the other program, at the boundary where a human is present, and
  it is the only place in this spec that touches a signer.
- The plan envelope is the **only** interface between the binaries. `banq-mcp`
  does not spawn `banq`, does not open a socket to it, and does not pass it an
  environment variable. The human runs the command.
- `banq tx submit` refuses a plan whose `schema_version` it does not know, or
  whose `chain_id`/`run` disagree with the configuration it loaded. The binaries
  ship from one commit but install independently; this is the guard against
  skew.

---

## 6. Module layout

```
banq-mcp-cmd/simulate.ts     simulate_supply|borrow|redeem|settle|liquidate
banq-mcp-cmd/prepare.ts      prepare_*  (build → simulate → plan)
banq-mcp-cmd/plan.ts         get_plan, get_tx_status
banq-mcp/plan-store.ts         memory store; optional disk backend
banq-cli-cmd/intent/plan.ts            Plan type, canonical encoding, hash
banq-cli-cmd/intent/encode.ts          intent → calldata (uses abi/abis.ts)
banq-cli-cmd/intent/decode.ts          calldata → intent (assertion path)
banq-cli-cmd/intent/pow-job.ts         mine task wrapper around pow/
banq-cli-cmd/intent/gas.ts             estimate + C-Chain max(gasUsed, ceil(limit/2))
banq-cli-cmd/tx.ts                     `banq tx submit` entry
banq-cli-cmd/tx/verify.ts              hash, chain, expiry, replay checks
test/mcp/prepare.test.ts
test/mcp/plan-hash.test.ts
test/mcp/tx-submit.test.ts
```

`banq-cli-cmd/intent/` is the shared core: encoding, decoding, the plan format, the
PoW job, and the gas rule. It contains no transport, no wallet, and no server
state, so both `banq-mcp` and `banq-owl` (F) can import it without importing
each other. `banq-mcp/` keeps only what belongs to the server: the plan store
and the tools.

`banq-cli-cmd/tx.ts` is linked by the **`banq` binary**, never by `banq-mcp`, and is
registered in `banq-cli/cli-router.ts` as a new top-level `tx` command. It reuses
`wallet/`, `pow/`, and `provider-pool`, and it is the one place in this spec
allowed to import a signer. The boundary test in A therefore stays green: the
signer exists in the other binary.

---

## 7. Plan envelope

```json
{
  "schema_version": 1,
  "plan_id": "01J…",
  "plan_hash": "0x…",
  "chain_id": 43114,
  "run": "v11c",
  "created_at": "2026-12-10T12:00:00Z",
  "expires_at": "2026-12-10T12:10:00Z",
  "to": "0x…",
  "value": "0",
  "data": "0x…",
  "intent": {
    "action": "supply",
    "pool": "P000",
    "token": "USDC",
    "amount": "100.0",
    "raw": "100000000"
  },
  "post_state": {
    "health": "2.41",
    "supply_shares": "…",
    "borrow_shares": "…"
  },
  "gas": { "estimate": "…", "limit": "…", "eip1559": true },
  "pow": {
    "required": false,
    "origin": null,
    "difficulty": "0",
    "block_hash": null,
    "job_id": null
  },
  "approval": { "required": false, "token": null, "spender": null, "amount": null },
  "warnings": [],
  "source_block": 12345678
}
```

`plan_hash = keccak256(canonical_json({schema_version, chain_id, run, to, value,
data, expires_at}))`. Canonical = sorted keys, no whitespace, integers as decimal
strings. `plan_id` is the ULID; `plan_hash` is what the signer verifies.
`schema_version` and `run` are inside the preimage, so a plan cannot be replayed
against a different contract set by editing unhashed metadata. `pow` stays
outside: the nonce lives in `data`, and `pow.origin` is re-checked against the
actual signer at submit.

For approval-requiring actions (`redeem`, `settle`, `liquidate` need position
approvals; `supply`/`borrow` may need token approvals) the plan carries **two
steps** as one intent, and `data` is step 1 while `next` holds step 2. The user
approves the pair, and `banq tx submit` submits both, checking the allowance
between them. This mirrors the existing `approveSupply`/`Supply` pattern.

---

## 8. Tool catalogue (delta)

| Tool | Arguments | Returns | Notes |
|---|---|---|---|
| `simulate_supply` | `pool`, `token`, `amount`, `user` | post-state, revert reason | no plan, no store |
| `simulate_borrow` | `pool`, `token`, `amount`, `user` | post-state, HF | same |
| `simulate_redeem` | `pool`, `token`, `amount`, `user` | post-state | same |
| `simulate_settle` | `pool`, `token`, `amount`, `user` | post-state | same |
| `simulate_liquidate` | `pool`, `victim`, `token`, `amount` | post-state | same |
| `prepare_supply` | `pool`, `token`, `amount`, `user` | plan envelope | requires `--enable-prepare` |
| `prepare_borrow` | same | plan | same |
| `prepare_redeem` | same | plan | same |
| `prepare_settle` | same | plan | same |
| `prepare_liquidate` | `pool`, `victim`, `token`, `amount`, `origin?` | plan | omit `origin` to defer mining |
| `get_plan` | `plan_id` | plan envelope | memory or disk |
| `get_tx_status` | `tx_hash` | receipt, events | read-only |

`prepare_*` and `simulate_*` accept an optional `origin`: the address that will
submit, i.e. the eventual `tx.origin`. It is **not** derived from `user`, because
`supply`/`borrow`/`settle` can be submitted by a third party on the owner's
behalf. Supply it and the plan arrives pre-mined; omit it and the plan is issued
unmined, to be mined at submit. See §9.

Excluded on purpose: `submit_plan`. In a local prepare-only model there is no
signer in the process, so a submit tool would either lie or need a key. The
handoff is a CLI command the human runs.

Annotations: `simulate_*` read-only; `prepare_*` non-destructive but not
read-only (they mutate the in-memory plan store); `get_*` read-only.

---

## 9. Data, permissions, and the PoW job

**PoW.** `pow(data, difficulty, { blockHash, address }, timeout)` from
`pow/index.ts` builds `keccak(blockHash ‖ address ‖ data)` and returns `data`
with an 8-byte nonce appended. `data` is
`selector ‖ abi.encode(token, value, 0)`, exactly as `pow_send` does today. The
puzzle binds **`tx.origin`** and the **`msg.data`** of the Pool call.

The bound address is the **submitter**, not the position owner. `Pool.supply`,
`borrow`, and `settle` all take an explicit `user_`, so a third party may submit
on someone's behalf and `origin ≠ user` is legal. `pow-tx.ts` already mines
against `signer.getAddress()`, which is the submitter for the current CLI.

Therefore:

- `prepare_*` mines only when `origin` is supplied; it records that address as
  `pow.origin` alongside the nonce.
- Without `origin`, issue the plan with `pow.required: true`, an empty
  `pow.block_hash`, and `pow.job_id: null`, then let `banq tx submit` mine — it
  has the signer and reads the freshest `blockHash()`.
- Mine against the final calldata, after any approval step is fixed.
- Re-read `pool.blockHash()` immediately before mining and store it in the plan.
- At submit, re-mine if `pool.blockHash()` differs **or** the signer's address
  differs from `pow.origin`. Never reuse a nonce bound to another sender. The
  cache refreshes after the contract's immutable `cacheTime_` elapses, and any
  successful gated call can trigger it, so treat the hash as short-lived.
- ERC-4337 bundlers break this: they change `tx.origin`/`msg.data`. Do not use
  one in B.

**Gas.** C-Chain charges `max(gasUsed, ceil(gasLimit / 2))`. Set `limit` close to
the estimate (e.g. estimate × 1.1), not to a round 500k, or the user pays for
half of the overestimate.

**Approvals.** Exact amounts only; never `type(uint256).max`. USDT-style tokens
require resetting to zero before a non-zero approve; encode that as a step.

**Permissions.** A disk plan store needs `--allow-write`. Because `banq-mcp` is a
separate binary, this no longer widens the artifact users already run:

1. **No disk store** (default): `prepare_*` returns the plan; the agent relays it
   or the user copies it to `banq tx submit --plan -`. The `banq-mcp` build stays
   at `--allow-env --allow-net --allow-read`.
2. **Disk store**: ship a `banq-mcp` build variant that adds `--allow-write`.
   Deno cannot scope a permission per call, so the grant is real — but it lands
   only on this binary. `banq` keeps no write permission, and `banq-owl` has
   its own separate grant.

Recommendation: start with (1); add (2) only if users find copy/paste painful.

---

## 10. stdout and process discipline

Unchanged from A. The plan is returned as `structuredContent`; the human-readable
summary goes in the text block. `banq tx submit` prints the decoded intent, hash,
and expiry to **stderr** when a TTY is present, then asks for confirmation
(`--yes` to skip). It never prints a signature to stdout.

---

## 11. Errors, limits, and warnings

| Case | Behavior |
|---|---|
| Simulation reverts | `isError`, decoded reason, no plan issued |
| HF would drop below 1 | plan issued with a hard warning; submit refuses unless `--force` |
| Oracle stale | warning with age; submit refuses beyond a threshold |
| Cap exceeded | `isError` before building |
| `origin` omitted | plan issued unmined (`pow.block_hash: null`); submit mines |
| Signer ≠ `pow.origin` | re-mine at submit; never broadcast a foreign nonce |
| PoW timeout | plan issued with `pow.job_id` pending; `get_plan` shows progress |
| Plan expired | `isError: plan_expired`; rebuild, never reuse |
| Hash mismatch at submit | hard fail, print both hashes |
| Chain mismatch | hard fail |
| Plan `run` mismatch | hard fail; the plan was built against a different contract set |
| Unknown `schema_version` | hard fail; tell the user to upgrade both binaries together |
| Nonce already used | detect via plan id + chain in a submitted-set; idempotent error |

Limits: one outstanding plan per `(user, pool, action)`; max 32 plans in memory;
plan TTL 10 minutes (PoW plans 30 minutes).

---

## 12. Security controls

1. Plan hash covers `{schema_version, chain_id, run, to, value, data,
   expires_at}`.
2. Decode-after-encode assertion: the decoded intent must equal the requested
   intent, else refuse to issue a plan.
3. Exact approvals only; reject max.
4. Re-simulate at submit; refuse if the post-state is materially worse than the
   plan (HF floor, amount).
5. `banq tx submit` prints both the plain-language intent and the hash before
   signing; `--yes` is explicit.
6. No signer import under `banq-mcp/mcp-main.ts` or `banq-mcp/**`; the
   boundary test stays.
7. PoW bound to `tx.origin`: the plan records `pow.origin` when it was mined, and
   submit re-mines on any sender or `blockHash` mismatch. Relayers are
   unsupported and documented as such.
8. `chain_id`, `run`, and `schema_version` checked at submit, because the two
   binaries are released together but installed separately.

---

## 13. Rollout and stop criteria

Ship when a user can go intent → plan → review → sign with Ledger → receipt
without the MCP process ever holding a key.

**Stop here if** you want the agent to propose but always require a human at the
keyboard. This is the safest useful write mode and the recommended default.

Open questions:

- Disk plan store vs stdin handoff (permission tradeoff above).
- Whether `prepare_liquidate` belongs in this phase at all, given the keeper
  model in F.
- Plan format versioning: keep `schema_version` and a migration note in
  `banq-cli-cmd/intent/plan.ts`.
