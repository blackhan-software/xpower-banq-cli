import { assert, assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";

Deno.test("mcp: tools/list exposes fifteen read-only tools", async () => {
  await with_client(async (client) => {
    const { tools } = await client.listTools();
    assertEquals(tools.map((tool) => tool.name).sort(), [
      "get_caps",
      "get_events",
      "get_health",
      "get_holders",
      "get_oracle",
      "get_pool",
      "get_pool_config",
      "get_position",
      "get_pow_difficulty",
      "get_rates",
      "get_skill",
      "get_vault",
      "list_event_types",
      "list_pools",
      "list_roles",
    ]);
    for (const tool of tools) {
      assertEquals(tool.annotations?.readOnlyHint, true, tool.name);
      assert(tool.inputSchema, `${tool.name} has no input schema`);
    }
  });
});

Deno.test("mcp: tool responses include text and structuredContent", async () => {
  await with_client(async (client) => {
    const result = await client.callTool({
      name: "list_event_types",
      arguments: {},
    });
    assertEquals(result.isError, false);
    const content = result.content as Array<{ type: string; text: string }>;
    assertEquals(content[0].type, "text");
    assert(content[0].text.startsWith("Supported event types: "));
    const data = await call_tool(client, "list_event_types", {});
    assert(Array.isArray(data.events));
  });
});
