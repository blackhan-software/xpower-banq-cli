# MCP-E — Smart account + session key

> **Status:** proposed · **Requires:** B · **Unlocks:** unattended operation
> **Authority delta:** the process holds a **bounded** session key; on-chain role
> permissions limit what it can do if the key leaks.

D and E are alternatives. D keeps the key out of the process and enforces policy
off-chain; E accepts a key in the process and enforces policy **on-chain**. E is
the stronger option when you want the agent to keep working while the user is
offline and you do not want to trust the server operator.

This spec is the one place where the "no secret in the MCP process" invariant is
deliberately relaxed. The safety argument is not "the key is absent"; it is "the
key cannot do much, and revocation is a Safe transaction."

---

## 1. Goal and non-goals

**Goal.** An agent acts on a Safe that owns the positions:

- assets and positions live in a Safe, not an EOA;
- the agent is a **role member** of a Zodiac Roles Modifier enabled on that Safe;
- the role allows only specific targets, selectors, and parameter ranges;
- the session key can be revoked by the Safe owner at any time;
- the agent can supply, borrow, repay, and rebalance within those bounds.

**Non-goals.** No governance authority, no arbitrary target, no delegatecall, no
unlimited approvals, no ownership of the Safe.

---

## 2. Threat-model delta

New authority: **signing with a bounded key**. The key is present in the process;
the on-chain role is the control.

| Mode | Example | Control |
|---|---|---|
| Key exfiltration | Agent reads env and posts the key | Bounded role: target/selector/amount limits; separate low-value Safe; short-lived key |
| Role escalation | Agent calls a governance selector | Role condition excludes ACMA/authority targets; selectors allowlisted |
| Parameter abuse | `borrow(type(uint256).max)` | Param conditions per selector; per-token caps |
| Target substitution | Call an attacker contract that looks like a pool | Target allowlist is exact addresses |
| Approvals | `approve(attacker, max)` | Role allows `approve` only with exact amount and pool spender; or forbid and pre-approve |
| Replay | Reuse a signed Safe tx | Safe nonce is monotonic; plan id tracked |
| PoW mismatch | Relayer changes `tx.origin` | No relayers; the role-member EOA submits directly |

The residual risk is the role configuration itself. A role that allows
`call(any)` is equivalent to giving away the Safe; the spec treats role policy as
security-critical code.

---

## 3. Architecture

```
┌────────────────────┐  execTransactionWithRole   ┌──────────────────────────┐
│ Agent process      │───────────────────────────►│ Zodiac Roles Modifier    │
│ (session key)      │   to, data, roleKey        │  target allowlist        │
│                    │                            │  selectors               │
│ banq-mcp           │                            │  param conditions        │
│  session key ──────┘                            │  send/delegatecall only  │
└────────────────────┘                            └────────────┬─────────────┘
                                                               │ call
                                                    ┌──────────▼──────────┐
                                                    │ Safe (owns assets)  │
                                                    └──────────┬──────────┘
                                                               │
                                                    ┌──────────▼──────────┐
                                                    │ Banq Pool           │
                                                    └─────────────────────┘

Owner keys never enter the agent process. Revocation = a Safe transaction that
updates the role or removes the member.
```

## 4. Sequence (with PoW)

```
Agent            Roles Modifier        Safe            Pool
  │ execTransactionWithRole              │               │
  │  to=Pool, data=supply(...)           │               │
  │─────────────────────────────────────►│               │
  │                  check role          │               │
  │                  target, selector,   │               │
  │                  params              │               │
  │                                      │── call ──────►│
  │                                      │   msg.sender=Safe
  │                                      │   tx.origin=agent EOA
  │                                      │   msg.data=supply(...)
  │                                      │               │  powlimited:
  │                                      │               │  keccak(blockHash,
  │                                      │               │    tx.origin, msg.data)
  │◄─────────────────────────────────────┤               │
```

PoW consequence: the puzzle binds **`tx.origin`** (the role-member EOA that sends
the transaction) and **`msg.data`** (the Pool call, because the Safe forwards the
call). So mine with the agent EOA's address and the Pool calldata. A meta-tx
relayer or ERC-4337 bundler changes `tx.origin` and breaks the nonce. Do not use
one.

---

## 5. Command surface

```sh
banq-mcp --mainnet \
  --safe 0xSafe… \
  --roles 0xRolesModifier… \
  --role 0xRoleKey… \
  --session-key-file ~/.config/banq/session.key
```

- `--role` is the public `bytes32` role key, not a secret.
- `--session-key-file` is read at startup; the key is not accepted on the command
  line (visible in `ps`) and not in the MCP config.
- The process should run as a dedicated OS user with `0600` on the key file.
- `--roles` defaults to the known Zodiac deployment on 43114; do not guess.
- Without `--safe`, E degrades to B/C.
- `--allow-read` already covers the key file, so E needs no new Deno permission.
  The widening is in what the process can *do*, and it is bounded on-chain.

---

## 6. Module layout

```
banq-mcp/safe/index.ts        Safe address, nonce, owners (read)
banq-mcp/safe/roles.ts        Roles Modifier ABI + role queries
banq-mcp/safe/execute.ts      encode execTransactionWithRole
banq-mcp/safe/policy.ts       local mirror of role conditions (pre-check)
banq-mcp-cmd/safe.ts        get_safe, get_role, get_role_permissions
banq-mcp-cmd/prepare.ts     prepare_* targeting the Safe
banq-mcp/signer/session.ts    session-key signer (the one allowed key)
test/mcp/safe.test.ts
test/mcp/roles-fork.test.ts       mainnet-fork test of a role condition
```

ABIs are JSON, no SDK. The Safe transaction service API is optional and not
required for correctness.

E is the only spec whose `banq-mcp` build imports a signer, and it imports
exactly one module: `banq-mcp/signer/session.ts`. The A boundary test gains
an allowlist entry for that path and stays in force for the three signer modules
under `wallet/` — the session key is not a wallet, is never persisted by
`wallet/`, and is never exported through `banq-cli-cmd/tx.ts`.

---

## 7. Tool catalogue (delta)

| Tool | Arguments | Returns | Notes |
|---|---|---|---|
| `get_safe` | — | address, owners, threshold, nonce, modules | read |
| `get_role` | — | role key, members, targets, selectors, conditions | read |
| `get_role_permissions` | `target?` | decoded conditions | read, for the agent to self-check |
| `prepare_supply` etc. | same as B | plan targeting Roles | `to = Roles`, `data = execTransactionWithRole(...)` |
| `submit_plan` | `plan_id` | `{ tx_hash }` | signs with the session key and submits |
| `get_tx_status` | `tx_hash` | receipt | read |

The plan's `to` is the Roles Modifier, not the Pool. The decode layer must show
both: "call Pool.supply(USDC, 100)" and "via role `banq-agent`".

---

## 8. Role policy (the real control)

Zodiac Roles conditions are evaluated on-chain. A conservative role:

```json
{
  "roleKey": "banq-agent",
  "members": ["0xAgentEOA…"],
  "targets": [
    {
      "address": "0xPoolP000…",
      "clearance": "call",
      "functions": [
        {
          "selector": "supply(address,uint256,uint256)",
          "condition": {
            "param": 1,
            "operator": "lessThanOrEqual",
            "value": "1000000000"
          }
        },
        { "selector": "redeem(address,uint256,uint256)" },
        { "selector": "settle(address,uint256,uint256)" }
      ]
    },
    {
      "address": "0xUSDC…",
      "clearance": "call",
      "functions": [
        { "selector": "approve(address,uint256)", "condition": "exact-pool-only" }
      ]
    }
  ],
  "execution": "send",        // never delegatecall
  "wildcard": false
}
```

Rules:

- Target allowlist is exact, per pool and per token.
- Function selectors are allowlisted; no fallback, no `*`.
- Amount conditions per token, in raw units.
- `approve` is allowed only to the Pool, exact amount; or pre-approve from the
  Safe and remove the selector entirely.
- No ACMA, Caps, Vault, or Oracle targets. Governance is out of scope.
- `execution: send`; delegatecall is forbidden.

The MCP server mirrors these conditions in `safe/policy.ts` as a **pre-check** to
fail fast. The on-chain modifier remains authoritative.

---

## 9. Data and call paths

- Read state from the Safe address, not the agent EOA.
- `healthOf(safe)` and position balances of the Safe are the relevant state.
- Nonce: read `safe.nonce()`, never cache across transactions.
- Plan hash covers B's preimage (`schema_version`, `chain_id`, `run`, `to`,
  `value`, `data`, `expires_at`) where `data` is the Roles calldata and therefore
  carries `roleKey` and `operation`.
- PoW: mine with the agent EOA and the Pool calldata; embed the nonce in the
  inner call before wrapping it in `execTransactionWithRole`. The plan's
  `pow.origin` must be the role-member EOA that submits.

---

## 10. stdout and process discipline

Same as C. The session key must never be logged, serialized in a plan, or
included in error messages. Redact any `0x` 64-hex string that appears near
"key" in logs.

---

## 11. Errors, limits, and warnings

| Case | Behavior |
|---|---|
| Role denies | on-chain revert; surface `role_denied` with the selector |
| Local pre-check fails | fail before signing, name the condition |
| Safe nonce changed | rebuild the plan |
| Session key missing/unreadable | start in read-only mode, warn |
| PoW timeout | plan pending, re-mine |
| Module disabled | refuse to sign, tell the user to check the Safe |
| Key file permissions too open | refuse to start |

Limits: one role per process; one Safe per process; max plan TTL 30 min.

---

## 12. Security controls

1. On-chain role: exact targets, selectors, and amount conditions.
2. `execution: send`, never delegatecall; no wildcard.
3. No governance/module targets.
4. Session key in a `0600` file, not argv or env; dedicated OS user. The build
   still has no `--allow-write`, so the key cannot be copied out by this process.
5. Dedicated Safe with limited capital; the agent never owns the Safe.
6. Local pre-check mirrors the role to fail fast (not to replace it).
7. Revocation documented: remove member or update role via Safe tx; disabling the
   Roles module is the nuclear option.
8. Plan hash covers the wrapped call, role key, and operation.
9. No relayers; PoW depends on the submitting EOA.

---

## 13. Rollout and stop criteria

Ship when a forked-mainnet test proves three denials: wrong target, wrong
selector, over-limit amount; plus one allowed supply through the role.

**Stop here if** you need unattended operation and want the guarantee to survive a
compromised MCP process. E is the end state for autonomy that does not trust the
operator.

Open questions:

- Whether to require a pre-approved allowance from the Safe and forbid `approve`
  in the role (simpler, safer).
- Whether to use a dedicated Safe per agent or one Safe with multiple roles.
- Whether the session key should be rotated on a schedule, and how rotation is
  automated without a human.
