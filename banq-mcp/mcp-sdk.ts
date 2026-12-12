/**
 * Typed bindings for the MCP SDK.
 *
 * The SDK's `package.json` maps subpath `types` to `.js` files, which Deno's
 * npm resolver does not pair with the sibling `.d.ts`. Types therefore come
 * from the extensionless specifier (type-checked, erased at runtime) and the
 * values from the `.js` specifier (runtime-resolvable).
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types";
import type { McpServer as McpServerType } from "@modelcontextprotocol/sdk/server/mcp";
import type { StdioServerTransport as StdioServerTransportType } from "@modelcontextprotocol/sdk/server/stdio";

// @ts-ignore: subpath types are missing; runtime resolves the .js file
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
// @ts-ignore: subpath types are missing; runtime resolves the .js file
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

export type { CallToolResult, McpServerType, StdioServerTransportType };

export const McpServerImpl = McpServer as unknown as typeof McpServerType;
export const StdioServerTransportImpl =
  StdioServerTransport as unknown as typeof StdioServerTransportType;
