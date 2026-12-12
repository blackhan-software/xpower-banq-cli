import { McpServerImpl, type McpServerType } from "./mcp-sdk.ts";

import pkg from "../package.json" with { type: "json" };
import type { McpContext } from "./mcp-context.ts";
import { register_tools } from "../banq-mcp-cmd/index.ts";

/**
 * Build the MCP server with the read-only toolbelt attached.
 */
export function create_server(ctx: McpContext): McpServerType {
  const server = new McpServerImpl({
    name: "banq-mcp",
    version: pkg.version,
  });
  // Governance indexing is warm-up work; never block initialize/tools on it.
  ctx.roles_index.start();
  register_tools(server, ctx);
  return server;
}
