# MCP-D — Hosted server + remote signer

> **Status:** proposed · **Requires:** B · **Unlocks:** unattended operation
> **Authority delta:** the process can request signatures from a remote signer;
> the key never enters the process, the model context, or client logs.

This is the centralized service. It is the only option that makes `banq-mcp.git`
non-empty: that repo becomes the **configuration home** (deployment manifests,
tenant config, signer policy) for a server built from the `banq-cli`
implementation. The code stays in `banq-cli`; the deployment does not.

D and [MCP-E](mcp-e.md) are alternatives, not steps. D enforces policy off-chain
in a signer boundary; E enforces it on-chain in a Safe role.

---

## 1. Goal and non-goals

**Goal.** Many users, one endpoint, no shared hot key:

- agents authenticate and act on behalf of a user;
- the server asks a remote signer (KMS/MPC/HSM) to sign;
- the signer enforces allowlist, caps, health-factor floor, and expiry **before**
  touching the key;
- every intent → plan → signature → transaction is auditable per tenant.

**Non-goals.** No key import, no plaintext key in env, no shared signer across
tenants without explicit delegation.

---

## 2. Threat-model delta

New authority: **signing, delegated**. The blast radius is now the signer policy,
not the absence of a key.

| Mode | Example | Control |
|---|---|---|
| Token theft | Stolen OAuth token drains a account | Scoped token, short TTL, per-tenant policy, revocation |
| Confused deputy | Tenant A's request signed with B's key | Tenant id in every policy evaluation; signer keyed by tenant |
| Policy bypass | Agent crafts calldata the policy does not understand | Policy evaluates decoded intent, not raw bytes; allowlist targets/selectors |
| Prompt injection | Model is told to raise its own cap | Caps are server config, not model-writable |
| Replay | Same plan submitted twice | Plan id + nonce per tenant, idempotent submit |
| Log leakage | Signature or token in logs | Redaction; never log `Authorization` or signed tx |
| Multi-tenant data leak | `get_position` returns another user's position | Session → subject binding; ignore agent-supplied user unless delegated |
| Signer outage | KMS down | Fail closed; no fallback to a local key |

The MCP process still never sees a private key. It does see a bearer token, which
is a secret; that is acceptable because it is scoped, revocable, and useless
without the policy engine.

---

## 3. Architecture

```
┌────────┐   OAuth 2.1 (PKCE)   ┌──────────────────────────────┐
│ Agent  │─────────────────────►│  banq-mcp serve (hosted)     │
└────────┘   Bearer token       │                              │
                                │  ┌────────────────────────┐  │
                                │  │ auth: resource server  │  │
                                │  │ tenant → subject       │  │
                                │  └───────────┬────────────┘  │
                                │  ┌───────────▼────────────┐  │
                                │  │ policy engine          │  │
                                │  │ allowlist, caps, HF,   │  │
                                │  │ expiry, simulated diff │  │
                                │  └───────────┬────────────┘  │
                                │  ┌───────────▼────────────┐  │
                                │  │ signer adapter         │  │
                                │  │ none | kms | mpc | hsm │  │
                                │  └───────────┬────────────┘  │
                                └──────────────┼───────────────┘
                                               │ sign request
                                    ┌──────────▼───────────┐
                                    │ KMS / MPC / HSM      │  key lives here
                                    │ (Turnkey, CDP,       │  never leaves
                                    │  Fireblocks, AWS KMS)│
                                    └──────────┬───────────┘
                                               ▼
                                      Avalanche C-Chain
```

Trust boundaries: the token boundary (agent ↔ server) and the signer boundary
(server ↔ KMS). A compromise of the server can *request* signatures; only the
policy engine inside the signer path bounds what it can request.

## 4. Sequence

```
Agent             Hosted MCP          Policy          KMS            Chain
  │ POST /mcp         │                  │              │               │
  │ Bearer …          │                  │              │               │
  │──────────────────►│ verify token     │              │               │
  │                   │ tenant, subject  │              │               │
  │ prepare_supply    │                  │              │               │
  │──────────────────►│ build + simulate │              │               │
  │                   │─────────────────►│ evaluate     │               │
  │                   │◄─────────────────┤ allow/deny   │               │
  │◄──────────────────┤ plan + hash      │              │               │
  │ submit_plan       │                  │              │               │
  │──────────────────►│ re-simulate      │              │               │
  │                   │─────────────────►│ evaluate     │               │
  │                   │                  │─────────────►│ sign          │
  │                   │                  │◄─────────────┤ signature     │
  │                   │ broadcast ───────┼──────────────┼──────────────►│
  │◄──────────────────┤ tx hash          │              │               │
```

---

## 5. Command surface

```sh
banq-mcp serve --http 0.0.0.0:8787 --auth=oauth --signer=kms
banq-mcp serve --http 127.0.0.1:8787 --auth=none --signer=none   # local/dev
```

`serve` is a transport switch inside the same binary, not a second program. The
stdio path from A and the HTTP path here share the tool layer, the plan store, and
the provider ring; only the transport and the auth middleware differ.

D does **not** serve C's loopback approval page and does not accept `--approve`:
the policy decision plus the remote signer's own confirmation replace the page.
C remains useful only as a stepping stone; if D is built directly on B, nothing
from C is required.

Configuration is env/file, never flags that contain secrets:

```
BANQ_MCP_TENANTS=/etc/banq/mcp/tenants.yaml
BANQ_MCP_POLICY=/etc/banq/mcp/policy.yaml
BANQ_MCP_OAUTH_ISSUER=https://auth.example
BANQ_MCP_SIGNER=kms|mpc|hsm|none
```

---

## 6. Module layout

```
banq-mcp/mcp-main.ts             `banq-mcp serve` dispatch (entry defined in A §6)
banq-mcp/serve.ts            `serve` handler: HTTP entry, graceful shutdown
banq-mcp/transport/http.ts   Streamable HTTP transport, session mgmt
banq-mcp/auth/oauth.ts       resource-server metadata, token verification
banq-mcp/auth/tenants.ts     tenant → subject → signer binding
banq-mcp/policy/engine.ts    evaluate(decoded intent, state) → allow/deny
banq-mcp/policy/schema.ts    YAML schema + validation
banq-mcp/signer/index.ts     Signer interface
banq-mcp/signer/{kms,mpc,hsm}.ts
banq-mcp/audit.ts            JSONL, append-only, per tenant
test/mcp/policy.test.ts
test/mcp/auth.test.ts
test/mcp/http.test.ts
```

### The `Signer` interface

```ts
export interface Signer {
  address(tenant: string): Promise<string>;
  sign(tenant: string, tx: UnsignedTx): Promise<SignedTx>;
  // policy is evaluated by the caller before sign(); adapters may re-check
}
```

Adapters are thin, because the real controls are in `policy/engine.ts`.

---

## 7. Configuration contract for `banq-mcp.git`

When D lands, `banq-mcp.git` holds **only** configuration and deployment:

```
banq-mcp.git/
├── README.md                 # what this repo is, how it relates to banq-cli
├── versions.yaml             # pinned banq-cli release tag + image digest
├── deploy/
│   ├── docker-compose.yml    # mcp + nginx + (optional) signer sidecar
│   ├── banq-mcp.service      # systemd unit, mirrors banq-api.service
│   └── nginx.conf            # /mcp → 127.0.0.1:8787, rate limit, TLS
├── policy/
│   ├── default.yaml          # conservative baseline
│   └── tenants/*.yaml        # per-tenant overrides
├── tenants/
│   └── example.yaml
├── .env.example              # names only, no values
└── docs/
    ├── onboarding.md
    └── runbook.md
```

The hosted service is the `banq-mcp` binary released from `banq-cli`; this repo
never contains the server, an ABI, or a key. `versions.yaml` pins the release tag
and image digest the deployment runs, so a binary upgrade and a policy change are
two reviewed commits rather than an invisible drift between what the spec describes
and what is running.

### Policy file (sketch)

```yaml
version: 1
tenant: example

allow:
  pools: [P000, P001]
  tokens: [USDC, USDT, AVAX]
  actions: [supply, borrow, redeem, settle]
  approvals: exact          # reject max

limits:
  per_tx_usd: 1000
  per_day_usd: 5000
  max_borrow_usd: 2000
  min_health_after: 1.5

expiry:
  plan_ttl_seconds: 600
  pow_plan_ttl_seconds: 1800

oracle:
  max_age_seconds: 300
  warn_age_seconds: 120

deny:
  governance_roles: true
  new_recipients: true      # require allowlisted recipient for redeem/settle
```

### Tenant file (sketch)

```yaml
tenant: acme
subject: did:key:z6Mk…
address: "0x…"              # the on-chain account the signer controls
signer: kms:acme-key
oauth:
  issuer: https://auth.example
  audience: banq-mcp
```

---

## 8. Tool catalogue (delta)

Same as B/C, plus:

| Tool | Arguments | Returns | Notes |
|---|---|---|---|
| `submit_plan` | `plan_id` | `{ tx_hash }` | signs via the adapter after policy; idempotent |
| `get_plan` | `plan_id` | plan, policy decision, tx | tenant-scoped |
| `get_tx_status` | `tx_hash` | receipt, events | tenant-scoped |
| `get_audit` | `plan_id` or range | audit records | admin scope only |

`submit_plan` is the only tool that can cause a signature. It takes a server-
issued `plan_id`; it never accepts calldata or a signature.

---

## 9. Data and call paths

- One shared `provider-pool` per instance; per-tenant rate accounting on top.
- Plan store is server-side, keyed by tenant, TTL-enforced.
- Policy evaluation uses **decoded intent plus a fresh simulation**, not the
  plan's cached post-state.
- Audit: append-only JSONL per tenant, fsync or ship to external storage.

---

## 10. stdout and process discipline

HTTP transport: stdout is not the protocol stream, but keep logs on stderr for
consistency. Emit structured JSON logs with request id, tenant, tool, plan id,
decision, and latency. Never log `Authorization`, signed transactions, or signed
payloads.

---

## 11. Errors, limits, and warnings

| Case | Response |
|---|---|
| Missing/invalid token | 401 + `WWW-Authenticate` with resource metadata |
| Wrong tenant | 403 |
| Policy deny | tool error `policy_denied` with the rule id |
| Signer unavailable | `signer_unavailable`, fail closed |
| Rate limit | 429 with `Retry-After` |
| Plan expired | `plan_expired` |
| Simulation worse than plan | `state_changed`, rebuild |
| Duplicate submit | idempotent success with the existing tx hash |

Limits: per-tenant concurrency, per-token/day spend, max request body, max
session count. OAuth: PKCE required, short access-token TTL, refresh or re-auth.

---

## 12. Security controls

1. OAuth 2.1 resource server: protected-resource metadata (RFC 9728), AS metadata
   discovery, PKCE, audience check.
2. Tenant isolation: every read and write bound to the token subject.
3. Policy on decoded intent; allowlist targets and selectors.
4. Exact approvals; reject `type(uint256).max`.
5. Health-factor floor enforced on the simulated post-state.
6. Plan expiry and replay protection.
7. Signer key never leaves KMS/MPC; no local fallback.
8. Audit log immutable per tenant; kills switch per tenant.
9. Rate limiting at nginx and in-process.
10. No `send_transaction`/`sign_message` tools; `submit_plan(plan_id)` only.

---

## 13. Rollout and stop criteria

Ship when two tenants can operate with separate signers and a deny is
demonstrated for each policy rule.

**Stop here if** you need unattended operation but want policy off-chain and
operated by you. (If you want the guarantees to survive a compromised server,
prefer [MCP-E](mcp-e.md).)

Open questions:

- Signer vendor and whether it supports Avalanche C-Chain natively.
- Whether the hosted service is public (any tenant) or invitation-only. Public
  read-only can be anonymous; writes cannot.
- Whether `banq-mcp.git` should also hold the Terraform/Ansible, or only compose
  + systemd. Default: compose + systemd, matching `banq-srv`.
- Whether `versions.yaml` pins a tag or a digest. Default: both — the tag for
  humans, the digest for the running container, with CI asserting they match.
