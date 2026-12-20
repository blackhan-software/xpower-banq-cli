import type { CallToolResult } from "../../banq-mcp/mcp-sdk.ts";
import type { McpContext } from "../../banq-mcp/mcp-context.ts";
import { respond } from "./schema.ts";

/** One MCP tool: data collection plus its model-facing text renderer. */
export type ToolDef<Args, Data> = {
  run(ctx: McpContext, args: Args): Promise<Data> | Data;
  render(data: Data, args: Args): string;
};

export function define_tool<Args, Data>(
  def: ToolDef<Args, Data>,
): ToolDef<Args, Data> {
  return def;
}

export function run_tool<Args, Data>(
  ctx: McpContext,
  def: ToolDef<Args, Data>,
  args: Args,
): Promise<CallToolResult> {
  return respond(async () => {
    const data = await def.run(ctx, args);
    return {
      text: def.render(data, args),
      structured: data as Record<string, unknown>,
    };
  });
}
