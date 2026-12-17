# 10 — Move signer-free provider networking out of `wallet/`

Priority: **lo**

## Problem

`wallet/provider-pool.ts` implements signer-free RPC provider pooling/failover and is imported
by both the CLI and the read-only MCP server (via `function/provider.ts`). However, it lives
under `wallet/`, so the MCP boundary test must explicitly allow one `wallet/` module while
forbidding all others.

Relevant locations:

- `wallet/provider-pool.ts`
- `function/provider.ts`
- `test/mcp/boundary.test.ts` (asserts the only wallet module in the MCP graph is
  `provider-pool.ts`)
- `wallet/index.ts` (signer adapters/wallet entry)

## Impact

- Layer naming is misleading: `wallet/` conceptually implies signer/key material, which MCP
  must avoid.
- Boundary rules depend on a filename whitelist, making accidental signer inclusion checks less
  intuitive.
- Harder to reason about dependency direction and documentation.

## Proposed changes

1. Move `provider-pool.ts` to a neutral networking/provider module (for example `function/` or a
   new `provider/` directory that neither signer nor contract layers own).
2. Update imports (`function/provider.ts`, tests, wallet modules, MCP).
3. Simplify the MCP boundary test to assert no `wallet/` modules are reachable at all.
4. Update `AGENTS.md` directory map and any architecture notes referencing the old path.

## Acceptance criteria

- `wallet/` contains only signer/wallet-related modules.
- MCP graph contains zero `wallet/` modules and still uses the provider pool through the neutral
  provider factory.
- All checks and boundary tests pass with the updated path.

## Tests

- Update `test/mcp/boundary.test.ts` assertions.
- Run provider-pool tests after moving the file.

## Notes / risks

This is a mechanical refactor; avoid changing behavior. Keep diff focused on imports/paths and
documentation.
