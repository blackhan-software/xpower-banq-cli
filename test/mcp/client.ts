// deno-lint-ignore-file no-explicit-any
import { assert } from "@std/assert";

import { Client, InMemoryTransportImpl } from "./sdk.ts";

import type { ContextOptions, McpContext } from "../../banq-mcp/mcp-context.ts";
import { context } from "../../banq-mcp/mcp-context.ts";
import { create_server } from "../../banq-mcp/mcp-server.ts";
import {
  CHAIN_ID,
  fixture_handlers,
  fixture_registry,
  FixtureProvider,
  type Reply,
  RUN,
} from "./fixture.ts";

/**
 * Call a tool, failing the test when the server returns an error envelope.
 */
export async function call_tool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, any>> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(
      `${name} failed: ${
        JSON.stringify(result.structuredContent ?? result.content)
      }`,
    );
  }
  assert(result.structuredContent, `${name} returned no structured content`);
  return result.structuredContent as Record<string, any>;
}

/**
 * Run a test against a server wired to the fixture provider over the SDK's
 * in-memory transport (no stdio, no network).
 */
export async function with_client(
  fn: (client: Client, ctx: McpContext) => Promise<void>,
  handlers: Map<string, Reply> = fixture_handlers(),
  options: Partial<
    Omit<ContextOptions, "network" | "chain_id" | "run">
  > = {},
): Promise<void> {
  const { provider = new FixtureProvider(handlers), registry, ...rest } =
    options;
  const ctx = context({
    network: "testnet",
    chain_id: CHAIN_ID,
    run: RUN,
    provider,
    registry: registry ?? (() => Promise.resolve(fixture_registry())),
    timeout_ms: 5_000,
    ...rest,
  });
  const server = create_server(ctx);
  const [client_transport, server_transport] = InMemoryTransportImpl
    .createLinkedPair();
  const client = new Client(
    { name: "banq-mcp-test", version: "0.0.0" },
    { capabilities: {} },
  );
  await Promise.all([
    server.connect(server_transport),
    client.connect(client_transport),
  ]);
  try {
    await fn(client, ctx);
  } finally {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
    ctx.destroy();
  }
}
