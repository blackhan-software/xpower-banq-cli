# 03 — Reduce process-environment coupling and hidden global registry state

Priority: **md**

## Problem

Runtime configuration is applied by mutating `Deno.env`:

- `cfg/runtime.ts` (`apply_config_defaults`, `apply_config_env`) writes flattened values into the
  process environment.
- `env/registry.ts` reads pools/caps/contacts with `Deno.env.toObject()` and caches discovery
  promises in a module-level `MEMO` map.
- `arg/opt-*.ts` and `env/find-by.ts` also read individual `Deno.env` values.
- MCP mitigates signer leakage via `apply_mcp_env(..., include_accounts: false)`, but still
  overwrites process env values.

## Impact

- Consumers are implicitly coupled to ambient global state rather than receiving typed config.
- Discovery memoization is keyed by `(chainId, run)` but not by provider/config source, so
  long-lived processes or tests changing endpoints/env can reuse unexpected cached registries.
- Testing requires manual cache clearing (`discover_clear`) and env teardown.
- Embedding or running multiple networks/configs in one process is error-prone.

## Proposed changes

1. Pass resolved runtime config (or a typed `Registry`/lookup object) explicitly into commands,
   registry discovery, and helpers where feasible.
2. If process env must remain for compatibility, isolate it behind a single adapter and document
   precedence/invariants clearly.
3. Include provider identity and relevant config identity in `MEMO` keys, or move the memo into a
   context object owned by the CLI/MCP process.
4. Make `discover`/`discover_pools` accept explicit config inputs rather than scanning
   `Deno.env` implicitly.
5. Ensure MCP continues never to receive signer keys and add a regression test for env isolation.

## Acceptance criteria

- Discovery cache cannot return a registry built for a different provider URL/config in the same
  process.
- Unit tests can construct discovery/config without mutating global process env (or with an
  injected env object consistently).
- CLI and MCP behavior and precedence remain unchanged: flags > shell env > config defaults.
- Existing boundary tests remain green.

## Tests

- Add tests creating two different providers/URL sets in one process and asserting separate
  registry results.
- Add tests for config precedence using an injected `EnvLike`.
- Verify MCP still strips `PRIVATE_KEY`/`HD_PATH` when applying config.

## Notes / risks

This is a cross-cutting refactor. Start by threading an explicit registry/config object through
the CLI/MCP command context, keeping a default env-backed adapter for backward compatibility.
