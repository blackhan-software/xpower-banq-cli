/**
 * Typed test-only bindings for the MCP SDK (see `banq-mcp/mcp-sdk.ts`).
 */
import { Client } from "@modelcontextprotocol/sdk/client";
import type { InMemoryTransport as InMemoryTransportType } from "@modelcontextprotocol/sdk/inMemory";

// @ts-ignore: subpath types are missing; runtime resolves the .js file
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

export { Client };

export const InMemoryTransportImpl =
  InMemoryTransport as unknown as typeof InMemoryTransportType;
