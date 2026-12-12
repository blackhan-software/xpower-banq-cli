import { assert, assertEquals } from "@std/assert";

import { with_client } from "../test/mcp/client.ts";

Deno.test("mcp: tools/list exposes fourteen read-only tools", async () => {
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
