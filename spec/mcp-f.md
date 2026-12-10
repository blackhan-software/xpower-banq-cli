# MCP-F — Keeper daemon (`banq-owl`, outside MCP)

> **Status:** proposed · **Requires:** B · **Unlocks:** —
> **Authority delta:** the daemon — not the MCP process — holds a signer and acts
> on a schedule.

Liquidation races, auto-repay thresholds, and rebalancing are continuous and
latency-sensitive. MCP is request/response; a model turn is the wrong clock. F
puts the loop in a normal long-running process and uses MCP only for visibility
and configuration.

This spec is orthogonal to C/D/E: it can land right after B and can reuse either
the remote signer from D or the Safe role from E.

---

## 1. Goal and responsibilities

**`banq-owl`** is the executable; *the keeper* is the role. The name points at
the one property neither sibling has: it is awake on the block clock, with no
human and no model turn to prompt it.

**Goal.** A daemon that:

- watches blocks and relevant events;
- evaluates health, oracle freshness, and liquidation opportunities;
- simulates, applies policy, signs, and submits within seconds;
- exposes status and alerts over MCP for humans and agents.

The clock is why this is a binary and not a tool. `PowLimited` keys the nonce on
`hash(blockHash, tx.origin, msg.data)`, so a nonce dies with the head it was mined
against. `banq` acts when a human asks, `banq-mcp` when an agent asks, `banq-owl`
when a block arrives — and it is already mining while the other two are still
composing a request.

### What it is responsible for

Three jobs, one loop, one key:

| Job | Fires when | Acts with |
|---|---|---|
| **Liquidate** | a watched victim's `healthOf` is below `trigger.health_below`, the oracle is fresh, and simulation shows profit | `liquidate(victim, partial_exp)` — PoW-gated, exponent picked so `liquidateDifficultyOf` is mineable within `pow.timeout_ms`; `square(...)` when the role is held (no PoW, and the only route once governance freezes an exponent at `64`) |
| **Defend** | one of the daemon's own positions approaches the floor | `repay` or `supply` before someone else's `liquidate` runs |
| **Rebalance** | idle balance or the debt mix drifts outside the configured band | supply / borrow / repay moves inside the same caps |

"Liquidate" here means absorption, not repayment: `_square` transfers
`total >> partial_exp` of the victim's supply **and** borrow to the daemon, then
reverts unless the daemon's own health is at least 100% afterwards. So the owl
must be capitalized, and it simulates its *post-absorption* book, not just the
victim's.

### What it is not responsible for

- **Not a strategist.** Pools, thresholds, and caps come from config; no runtime
  search for new venues or parameters.
- **Not an oracle.** It reads `healthOf` and oracle timestamps; it never quotes a
  price it then trades against.
- **Not a server.** It serves no MCP client; `banq-mcp` reads its socket and
  state file. The direction is always MCP → owl.
- **Not a treasury.** Authority is the narrow role from D/E, the hot balance is
  capped by policy, and the kill switch is re-checked every iteration.

**Non-goals.** No model in the hot path. No chat-driven execution. No arbitrary
strategy engine.

---

## 2. Threat-model delta

New authority: **unattended signing in a daemon**. Same posture as E, but the
process runs continuously, so key exposure and runaway loops matter more.

| Mode | Example | Control |
|---|---|---|
| Runaway loop | Bug submits every block | Rate limit, per-block dedupe, circuit breaker |
| Liquidation error | Wrong victim or amount | Simulate + policy + caps before signing |
| Key exposure | Daemon env leaks | Same controls as D/E; prefer Safe role or KMS |
| Stale oracle | Liquidate on a bad quote | Freshness check; refuse stale |
| PoW timeout | Miss the race | Pre-mine when possible; bounded timeout; skip |
| Duplicate action | Restart replays a tx | Persist last block/tx, idempotency by plan id |
| Griefing | Someone spams tiny positions | Minimum profitability threshold |

The daemon is a hot wallet by nature; keep its balance small and its authority
narrow.

---

## 3. Architecture

```
┌──────────────┐   newHeads / logs    ┌───────────────────────────────┐
│ C-Chain RPC  │─────────────────────►│  banq-owl                     │
└──────────────┘                      │                               │
                                      │  watch ──► read ──► decide    │
┌──────────────┐   get_alerts         │        ──► simulate           │
│ banq-mcp     │◄─────────────────────┤        ──► policy             │
│ (stdio/http) │   get_status         │        ──► pow                │
└──────────────┘   get_opportunities  │        ──► sign ──► submit    │
                                      └───────────┬───────────────────┘
                                                  ▼
                                          C-Chain

MCP is not in the hot path. It reads the daemon's state file / socket and can
update thresholds; it never drives an execution.
```

## 4. Loop sequence

```
block ──► fetch head
           │
           ├─► refresh watched positions (cache)
           ├─► for each position: healthOf, oracle freshness
           │      └─ if HF < trigger and not already queued:
           │            simulate liquidate (own post-absorption health)
           │            policy: profit ≥ floor, victim not self, caps ok
           │            mine PoW (bounded)
           │            sign + submit
           │            record plan id + tx hash
           ├─► defend: own positions near the floor ──► repay / supply
           ├─► rebalance: band breached ──► move funds within caps
           └─► sleep / await next head
```

The loop is idempotent per block and per position. A restart reads the last
processed block from the state file.

---

## 5. Command surface

```sh
banq-owl run --config owl.yaml --mainnet [--rpc URL ...]
banq-owl status
banq-owl stop
banq-mcp --mainnet --owl-socket /run/banq/owl.sock
```

Provider resolution is shared with `banq` and `banq-mcp`: the base-YAML
built-in ring is the default (mainnet: `https://avalanche.publicnode.com` and
`https://api.avax.network/ext/bc/C/rpc`), and any explicit `--rpc` replaces the
entire ring (repeatable or comma-separated) rather than appending.

`banq-owl` owns the loop and the signer. `banq-mcp --owl-socket` is a
read-only view: live status over the socket, and the keeper's state file when the
daemon is down. No MCP tool can enqueue an action, and the MCP binary needs no new
permission for this — a unix socket is `--allow-net`, and the state file is
`--allow-read`, both already granted.

MCP tools (read-only unless noted; `owl` is the `banq-owl` daemon):

```
get_alerts            recent alerts and actions
get_status            loop health, last block, last tx, error count
get_opportunities     current candidates with estimated profit
get_owl_config        current thresholds (redacted)
set_owl_thresholds    non-destructive config write (optional; audit-logged)
```

`set_owl_thresholds` is the only mutating tool, and it does not touch funds.
It sends the new values **over the socket**; `banq-owl` validates them, writes
the config file, and reloads. `banq-mcp` never writes disk, which is why it keeps
`--allow-write` off entirely. Keep the tool optional.

---

## 6. Module layout

```
banq-cli/owl-main.ts              `banq-owl` entry (run/status/stop)
banq-cli-cmd/owl/loop.ts              block subscription / polling
banq-cli-cmd/owl/watch.ts             position cache, event decode
banq-cli-cmd/owl/decide.ts            health, freshness, profitability
banq-cli-cmd/owl/execute.ts           simulate → policy → pow → sign → submit
banq-cli-cmd/owl/policy.ts            thresholds, caps, allowlist
banq-cli-cmd/owl/state.ts             persisted last block/tx, plan ids
banq-cli-cmd/owl/alerts.ts            ring buffer + optional webhook
banq-mcp-cmd/owl.ts         the read tools above
test/owl/decide.test.ts
test/owl/loop-fork.test.ts        forked-mainnet scenarios
```

`banq-owl` is a third binary: `--allow-env --allow-net --allow-read
--allow-write`. It is the only one with `--allow-write`, and the grant exists for
`$XDG_STATE_HOME/banq/owl/`. `banq` and `banq-mcp` keep their narrower
profiles, so an agent-facing process never inherits a state directory it can
write. Because the daemon only runs on a server, build it for `linux x86_64` and
`linux aarch64` alone; `banq` and `banq-mcp` keep all six targets each.

`banq-owl` imports `banq-cli-cmd/intent/` — the encode/decode/plan/gas/PoW core that
B introduced — and never `banq-mcp/`. That is why the intent core lives
outside the MCP package: two binaries share it without one importing the other's
server code.

---

## 7. Configuration (sketch)

```yaml
version: 1
network: mainnet
pools: [P000, P001, P002]

watch:
  mode: heads              # heads | poll
  poll_ms: 2000
  lookback_blocks: 50

trigger:
  health_below: 1.02
  oracle_max_age_seconds: 300
  min_profit_usd: 5

limits:
  max_actions_per_block: 1
  max_actions_per_hour: 30
  max_gas_price_gwei: 40
  max_spend_usd_per_day: 500

pow:
  timeout_ms: 30000
  pre_mine: true

signer:
  kind: safe-role          # safe-role | kms | eoa
  safe: "0xSafe…"
  roles: "0xRolesModifier…"  # same modifier as MCP-E
  role_key: "0x…"
  # or kms: acme-key

safety:
  dry_run: false
  allow_self_liquidation: false
  kill_switch_file: /run/banq/owl.stop
```

`kill_switch_file` is checked every iteration; its presence stops signing without
stopping the process.

---

## 8. Data and call paths

- One `provider-pool`, shared with the daemon's own reads and resolved with the
  same rule as `banq`/`banq-mcp`: base-YAML built-in ring by default; an
  explicit `--rpc` replaces the entire ring.
- Position cache refreshed on new heads; full refresh every N blocks.
- Oracle freshness read per candidate; never reuse a cached quote for execution.
- PoW: mine against the final calldata and the submitting EOA (or Safe role EOA),
  re-read `blockHash()` immediately before mining.
- State: SQLite or JSON at `$XDG_STATE_HOME/banq/owl/`; fsync on tx record.

---

## 9. stdout and process discipline

- Daemon logs structured JSON to stderr (systemd journal).
- stdout is unused; `--json` prints one status object.
- Graceful shutdown on `SIGTERM`: stop accepting new work, finish the in-flight
  tx, flush state.

---

## 10. Errors, limits, and warnings

| Case | Behavior |
|---|---|
| RPC outage | Retry with backoff; alert after threshold |
| Simulate reverts | Skip candidate, log reason |
| Policy deny | Skip, count, alert if repeated |
| PoW timeout | Skip candidate; never submit without a valid nonce |
| Nonce conflict | Refresh nonce, retry once |
| Gas above cap | Skip |
| Repeated errors | Circuit breaker pauses signing, keeps reading |

Limits: one in-flight tx at a time unless explicitly configured otherwise;
per-block and per-hour caps; profitability floor.

---

## 11. Security controls

1. Separate OS user and systemd unit. `banq-owl` is the only binary granted
   `--allow-write`, and only its state directory and its own config file are
   expected to exist under it.
2. Signer is `safe-role` or `kms`; a raw EOA is allowed only as a documented
   low-balance fallback.
3. Policy evaluated on decoded intent + fresh simulation.
4. Cap per action, per block, per day; gas price cap.
5. Kill switch file and `SIGTERM`.
6. Idempotency: plan id + block + position; restart-safe.
7. No MCP path can trigger execution; only read + threshold config. `banq-mcp`
   reaches the daemon over a socket, with no write permission of its own.
8. Audit every action with intent, simulation, policy decision, tx hash.

---

## 12. Tests and acceptance criteria

- [ ] Decide: HF just above/below threshold, stale oracle, unprofitable.
- [ ] Fork test: liquidate a seeded underwater position on a fork; verify profit.
- [ ] Fork test: refuse to absorb a victim whose delta collateral would leave the
      daemon below 100% health.
- [ ] Defend: a seeded near-floor own position is topped up before `healthOf`
      crosses 1.0.
- [ ] Rebalance: a band breach produces one capped move per block, and none
      while inside the band.
- [ ] Restart mid-block does not double-submit.
- [ ] Kill switch prevents signing within one iteration.
- [ ] Policy deny for each limit (gas, spend, per-block).
- [ ] MCP tools read status without a live chain (state file).
- [ ] MCP `set_owl_thresholds` rejects unknown keys and out-of-range values.
- [ ] `deno info banq-cli/owl-main.ts` shows no `banq-mcp/**`, and
      `deno info banq-mcp/mcp-main.ts` shows no `banq-cli-cmd/owl/**`.

---

## 13. Rollout and stop criteria

Ship when a fork scenario liquidates correctly and the kill switch is proven.

**Stop here if** your only remaining need is automation. F is the operational end
state; A–C plus F covers advisory and safe execution, and D or E supplies the
signer.

Open questions:

- Event subscription (`eth_subscribe`) vs polling. Websocket is lower latency but
  adds reconnect complexity.
- Whether `set_owl_thresholds` belongs in MCP at all, or should stay a CLI
  command to keep MCP strictly read-only.
- Whether to run one daemon per pool or one daemon with a pool set.
