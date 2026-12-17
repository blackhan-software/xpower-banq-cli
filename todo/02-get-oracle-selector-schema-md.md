# 02 — `get_oracle` selector is optional in schema but required at runtime

**Priority:** md  
**Status:** observed on Avalanche mainnet (`43114`), run `v11c`, 2026-12-17  
**Area:** `banq-mcp-cmd/index.ts`, `banq-mcp-cmd/get-oracle.ts`

## Problem

The MCP input schema for `get_oracle` marks both `pool` and `oracle` as optional, with no cross-field requirement. The handler immediately rejects a call that supplies neither:

`pass either \`pool\` or \`oracle\``

This is a contract mismatch between the advertised tool schema and the runtime behavior. Schema-driven clients can generate or accept an invalid no-argument call and then receive a tool-level error.

## Observed evidence

- `get_oracle({})` called twice: both returned `pass either \`pool\` or \`oracle\``.
- Calls with `pool`, with `oracle`, with both matching, and with both conflicting were all handled by the handler.
- The registered schema in `banq-mcp-cmd/index.ts` is:

```ts
inputSchema: {
  pool: POOL.optional(),
  oracle: ORACLE.optional(),
  source: TOKEN.optional(),
  target: TOKEN.optional(),
}
```

- A related handler guard also requires `source` and `target` together (`pass both source and target, or neither`), while the schema marks each independently optional.

## Expected behavior

Pick and enforce one coherent contract:

- **Preferred:** a valid call requires a selector: at least one of `pool` or `oracle`. Express this in the advertised input schema (JSON Schema `anyOf`/`oneOf` or a Zod object refinement, whichever the MCP SDK supports) and keep the runtime guard as defense in depth.
- Also express the `source`/`target` both-or-neither constraint at schema level if feasible.
- If no-argument behavior is intentionally desired instead, implement an all-pool/all-oracle response in `get_oracle` rather than rejecting the call; do not leave schema and runtime contradictory.

When `pool` and `oracle` are both supplied, retain the existing mismatch check (`oracle does not match pool`).

## Requirements

1. Update the `get_oracle` input schema so a caller with neither `pool` nor `oracle` is rejected during MCP input validation with a clear schema error, or implement the documented no-arg behavior. Confirm the chosen constraint is visible in `tools/list` output.
2. Keep the runtime validation guards in `get_oracle.ts` as a fallback, with consistent wording.
3. Add schema-level validation for `source`/`target` pairing if the SDK/Zod wiring supports it; otherwise document why it remains a handler check.
4. Update tool description if validation rules or selector semantics change.

## Acceptance criteria

- [ ] `tools/list` schema for `get_oracle` communicates that either `pool` or `oracle` is required; no-selector calls fail as input-validation errors (not handler errors), or no-selector succeeds with a documented all-pool response.
- [ ] `get_oracle({pool:"P000"})`, `get_oracle({oracle:"T000"})`, matching pool+oracle, and conflicting pool+oracle all retain expected results/errors.
- [ ] Calling with only `source` or only `target` has a schema-consistent error behavior.
- [ ] Existing oracle tests pass and new tests cover the no-selector contract.

## Test plan

- Add tests in `banq-mcp-cmd/get-oracle.test.ts` and/or `banq-mcp-cmd/index.test.ts` asserting the registered schema and no-argument behavior.
- Verify the generated tool metadata via a test inspecting the MCP schema or calling `get_oracle` with `{}` through the in-memory MCP transport.
- Run `npm test`, `deno check`, and `deno fmt --check`.

## Out of scope

- Changing direction filtering semantics (currently `source`/`target` select the pair; both directions are returned for the pair).
- Changing oracle quote/freshness calculations.
