// deno-lint-ignore-file no-explicit-any
import { assertEquals } from "@std/assert";

import { call_tool, with_client } from "../test/mcp/client.ts";

Deno.test("mcp: list_roles reconstructs the ACMA state", async () => {
  await with_client(async (client) => {
    const data = await call_tool(client, "list_roles");
    assertEquals(data.events, 0);
    assertEquals(data.partial, false);
    assertEquals(data.scan.deploy_block, 0);
    assertEquals(data.roles.length, 2);
    assertEquals(data.roles.map((role: any) => role.name), ["ADMIN", "PUBLIC"]);
    assertEquals(data.targets.length, 0);
    assertEquals(data.truncated, false);
  });
});
