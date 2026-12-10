# MCP-C — In-chat approval

> **Status:** proposed · **Requires:** B · **Unlocks:** —
> **Authority delta:** the process can route a signing request to a wallet, but
> the key and the signature remain outside it.

Option B asks the user to leave the chat, copy a plan, and run a command. Option
C keeps the approval one click away without putting a key in the process: the
server serves a local approval page, the wallet signs, and the signed
transaction comes back to the server to broadcast.

This is the best UX-to-safety ratio for a consumer-facing agent. It is also the
point where a dependency decision (local page vs WalletConnect) affects the
censorship-resistance goal, so that choice is explicit below.

---

## 1. Goal and non-goals

**Goal.** From a `prepare_*` plan, obtain a signature with a human review step:

- the approval page renders the same decoded intent, recipient, amount, and
  `plan_hash` the agent showed;
- the wallet signs exactly the bytes whose hash was displayed;
- the server never sees a private key, mnemonic, or keystore.

**Non-goals.** No unattended signing, no session keys, no remote signer. Those
are D and E.

---

## 2. Threat-model delta

New authority: **routing a signing request**. The process can now cause a wallet
prompt. The key stays in the wallet, but a malicious server could prompt for the
wrong thing.

| Mode | Example | Control |
|---|---|---|
| Approval-page spoofing | Page shows "supply" but signs a transfer | Page is generated from the plan hash; wallet signs the hash; server verifies before broadcast |
| Cross-site request | A random tab posts to `127.0.0.1:PORT` | Loopback bind, unguessable session token in the URL, `Origin` check, `SameSite=Strict` cookie |
| Replay of approval | Same signed tx submitted twice | Plan id + nonce tracking; reject duplicates |
| Session fixation | Attacker pre-opens the approval URL | Token is minted per plan, single-use, expires with the plan |
| Plan swap between pages | Two tabs, two plans | The signed tx must hash to the plan id in the request |
| Relay dependency | WalletConnect outage blocks signing | Local page is the default; WalletConnect is opt-in |

The MCP process is still not trusted with funds; it is trusted to *display*
correctly. The hash binding is what makes that acceptable.

---

## 3. Architecture — local approval page (default)

```
┌────────┐  prepare_supply   ┌──────────────────────────────┐
│ Agent  │──────────────────►│  banq-mcp                    │
└───┬────┘                   │                              │
    │◄───────────────────────┤  plan { id, hash, intent }   │
    │                        │                              │
    │  request_approval      │  ┌────────────────────────┐  │
    │───────────────────────►│  │ approval server        │  │
    │                        │  │ 127.0.0.1:PORT         │  │
    │◄───────────────────────┤  │ /approve/<token>       │  │
    │  { url, expires_at }   │  └───────────┬────────────┘  │
    │                        └──────────────┼───────────────┘
    │  open URL (elicitation)               │ HTTP (loopback)
    ▼                                       ▼
┌─────────────────────────────────────────────────────────────┐
│ Browser                                                     │
│  renders intent + plan_hash                                 │
│  wallet (extension) signs the exact tx                      │
│  POST signed tx back to the loopback approval server        │
└─────────────────────────────────────────────────────────────┘

     approval server: verify plan hash, then broadcast
                              │
                              ▼
                     Avalanche C-Chain
```

The wallet lives in the browser. The server only receives a signed transaction,
which it verifies against the plan hash before broadcasting.

## 3b. Architecture — WalletConnect (opt-in)

```
banq-mcp ── pairing URI ──► agent shows QR/URI ──► user's mobile wallet
        ◄── signed tx ───── relay (third party) ◄──
```

This removes the desktop-browser requirement but adds a relay dependency and a
project id. It is **not** the default, because a centralized relay is exactly the
kind of chokepoint the local design is meant to avoid. Offer it as a flag for
users who need mobile signing.

## 4. Sequence

```
Agent              banq-mcp              Browser/Wallet        Chain
  │ prepare_supply   │                        │                 │
  │─────────────────►│                        │                 │
  │◄─────────────────┤ plan + hash            │                 │
  │ request_approval │                        │                 │
  │─────────────────►│ mint token, serve page │                 │
  │◄─────────────────┤ { url }                │                 │
  │ open URL ────────────────────────────────►│                 │
  │                  │◄── GET /approve/<tok> ─┤                 │
  │                  │    intent + hash       │                 │
  │                  │                        │ user reviews    │
  │                  │◄── POST signed tx ─────┤ wallet signs    │
  │                  │ verify hash + nonce    │                 │
  │                  │────────────────────────┼────────────────►│
  │                  │◄───────────────────────┼─────────────────┤
  │ get_plan/status  │                        │                 │
  │─────────────────►│                        │                 │
  │◄─────────────────┤ broadcast/receipt      │                 │
```

---

## 5. Command surface

```sh
banq-mcp --mainnet --enable-prepare --approve=local
banq-mcp --mainnet --enable-prepare --approve=walletconnect --wc-project-id …
banq-mcp --mainnet --enable-prepare --approve=none   # behaves like B
```

- `--approve=local` starts the loopback approval server on an ephemeral port.
- `--approve=walletconnect` uses the relay; requires a project id.
- The approval server binds `127.0.0.1` only. There is no option to bind `0.0.0.0`.
- The listener lives in `banq-mcp` and needs no new permission: the binary is
  already built with `--allow-net` for RPC. `banq` is untouched, and an agent that
  spawns the MCP binary still cannot reach a signer through it.

---

## 6. Module layout

```
banq-mcp/approval/server.ts     loopback HTTP, token minting, CSP headers
banq-mcp/approval/page.ts       server-rendered HTML (no framework)
banq-mcp/approval/wallet.ts     browser wallet JSON-RPC shim
banq-mcp/approval/verify.ts     hash, nonce, expiry, chain checks
banq-mcp/approval/wc.ts         optional WalletConnect adapter
banq-mcp-cmd/approval.ts      request_approval, submit_plan
test/mcp/approval.test.ts           token, CSRF, replay, expiry
test/mcp/approval-e2e.test.ts       headless page + fake wallet
```

The page needs no build step: one HTML file with inline CSS and a small script.
Keeping it dependency-free also keeps it auditable.

---

## 7. Tool catalogue (delta)

| Tool | Arguments | Returns | Notes |
|---|---|---|---|
| `request_approval` | `plan_id` | `{ url, token, expires_at }` | mints a single-use token and serves the page |
| `submit_plan` | `plan_id` | `{ tx_hash }` | broadcasts the signature the page already delivered; verifies hash/chain/nonce |
| `get_plan` | `plan_id` | plan + approval state | poll for `pending`/`approved`/`broadcast` |

The signed transaction **never travels through MCP**. The page POSTs it to the
loopback server, which stores it against the plan id after checking the hash.
`submit_plan` only names the plan: it accepts no bytes, no calldata, and no
signature, so shared-contract rule 3 holds even in the one option that handles a
signature.

`submit_plan` exists here because the signature is produced by the wallet, not
the server. It must reject any plan whose stored transaction does not hash to the
plan hash, and any plan past `expires_at`.

Annotations: `request_approval` is non-destructive; `submit_plan` carries
`destructiveHint: true`, `idempotentHint: true` keyed on `plan_id`.

---

## 8. Data and approval binding

- The page is generated **only** from the stored plan; it cannot be influenced by
  agent-supplied HTML.
- The page displays: action, pool, token, amount, recipient, `chain_id`,
  `plan_hash` (abbreviated + full on expand), and `expires_at`.
- The wallet is asked to sign the transaction object `{to, value, data, chainId,
  nonce, gas}`; the server recomputes `plan_hash` from the signed tx the page
  delivered over loopback and compares.
- The approval token is 128 bits from `crypto.getRandomValues`, single-use, and
  bound to `plan_id`.
- No cookies are needed; the token is in the path. Set `Referrer-Policy:
  no-referrer` and a strict CSP.

---

## 9. stdout and process discipline

- The approval server logs to stderr only.
- The MCP tool returns the URL; the host opens it via URL-mode elicitation, or the
  agent shows it. Never return the token in the human-readable text block.
- Shut the approval server down when the plan expires or the MCP process exits.

---

## 10. Errors, limits, and warnings

| Case | Behavior |
|---|---|
| Token reused | 410 Gone |
| Wrong `Origin` | 403 |
| Expired plan | 410, page shows "plan expired" |
| Hash mismatch | 400, log both hashes, do not broadcast |
| Chain mismatch | 400 |
| Wallet rejects | `isError: user_rejected` |
| Broadcast fails | `isError` with decoded reason; plan stays retryable until expiry |
| Port unavailable | fall back to the next ephemeral port; report the actual URL |

Limits: one active approval per plan; max 8 concurrent plans; page request
timeout 5 min.

---

## 11. Security controls

1. Loopback-only bind; no configuration to change it.
2. Single-use, per-plan token; no token in logs.
3. `Origin`/`Sec-Fetch-Site` check on the POST.
4. Strict CSP (`default-src 'none'`), no external scripts, no inline eval.
5. Hash binding verified server-side before broadcast.
6. Replay guard: plan id + chain + nonce set.
7. No signer import under `banq-mcp/mcp-main.ts` or `banq-mcp/**`; the
   boundary test stays.
8. WalletConnect project id is configuration, never a signing secret; document
   that it enables a third-party relay.

---

## 12. Tests and acceptance criteria

- [ ] A plan rendered by `request_approval` shows exactly the stored intent.
- [ ] A signed tx with one byte changed is rejected by hash.
- [ ] Token replay returns 410.
- [ ] Cross-origin POST returns 403.
- [ ] Expired plan cannot be submitted.
- [ ] `--approve=none` restores B behavior and does not open a port.
- [ ] No key material is ever read from env or disk by the approval path.
- [ ] `submit_plan` rejects every argument except `plan_id`; the tool schema has
      `additionalProperties: false`.
- [ ] `deno info banq-mcp/mcp-main.ts` shows none of `wallet/index.ts`,
      `wallet/pk-wallet.ts`, `wallet/hw-ledger-wallet.ts`.
- [ ] Manual: MetaMask on Avalanche C-Chain signs and broadcasts a testnet supply.
- [ ] Manual: Ledger path from B still works and is unaffected.

---

## 13. Rollout and stop criteria

Ship when a user can approve in-chat on testnet with a browser wallet, and the
hash binding is demonstrated by a tamper test.

**Stop here if** you want human-in-the-loop writes with a good UX and no
unattended authority. C plus B is a complete product for a consumer copilot.

Open questions:

- Whether to ship WalletConnect at all in the first cut, given the relay
  dependency. Default plan: local page first, WalletConnect behind a flag.
- Whether the page should support Ledger over WebHID instead of an extension.
- Whether `request_approval` should be a tool or a `Prompt`/elicitation only.
