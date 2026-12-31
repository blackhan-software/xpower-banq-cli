import { assert, assertEquals } from "@std/assert";
import { createHash } from "node:crypto";

import pkg from "../../package.json" with { type: "json" };
import manifest from "../../skills/manifest.json" with { type: "json" };
import { TOOL_NAMES } from "../../banq-mcp-cmd/index.ts";
import { call_tool, with_client } from "./client.ts";

type SkillManifest = {
  skills: Array<{ name: string; path: string; description: string }>;
};

const SKILL_TEXT = Deno.readTextFileSync("skills/banq/SKILL.md");
const SKILL_SHA256 = createHash("sha256").update(SKILL_TEXT).digest("hex");

Deno.test("mcp skills: resources list and read bundled skill assets", async () => {
  await with_client(async (client) => {
    const { resources } = await client.listResources();
    const by_uri = new Map(
      resources.map((resource) => [resource.uri, resource]),
    );
    const entry = (manifest as SkillManifest).skills[0];
    const skill_uri = `banq://skills/${entry.path}`;
    assert(by_uri.has("banq://skills"), "skills index resource missing");
    assertEquals(by_uri.get("banq://skills")?.mimeType, "application/json");
    assert(by_uri.has(skill_uri), "banq skill resource missing");
    assertEquals(by_uri.get(skill_uri)?.mimeType, "text/markdown");

    const index = await client.readResource({ uri: "banq://skills" });
    assertEquals(index.contents.length, 1);
    assertEquals(index.contents[0].mimeType, "application/json");
    const index_content = index.contents[0];
    assert(
      "text" in index_content && typeof index_content.text === "string",
      "index resource must be text",
    );
    const parsed = JSON.parse(index_content.text) as Array<{
      name: string;
      description: string;
      uri: string;
      version: string;
      sha256: string;
    }>;
    assert(Array.isArray(parsed) && parsed.length === 1);
    assertEquals(parsed[0].name, entry.name);
    assertEquals(parsed[0].description, entry.description);
    assertEquals(parsed[0].uri, skill_uri);
    assertEquals(parsed[0].version, pkg.version);
    assertEquals(parsed[0].sha256, SKILL_SHA256);

    const markdown = await client.readResource({ uri: skill_uri });
    assertEquals(markdown.contents.length, 1);
    assertEquals(markdown.contents[0].mimeType, "text/markdown");
    const markdown_content = markdown.contents[0];
    assert(
      "text" in markdown_content && typeof markdown_content.text === "string",
      "skill resource must be text",
    );
    assertEquals(markdown_content.text, SKILL_TEXT);
  });
});

Deno.test("mcp skills: get_skill returns default, named and error results", async () => {
  await with_client(async (client) => {
    const entry = (manifest as SkillManifest).skills[0];
    const default_skill = await call_tool(client, "get_skill");
    assertEquals(default_skill.name, "banq");
    assertEquals(default_skill.description, entry.description);
    assertEquals(default_skill.version, pkg.version);
    assertEquals(default_skill.server_version, pkg.version);
    assertEquals(default_skill.sha256, SKILL_SHA256);
    assertEquals(default_skill.mime_type, "text/markdown");
    assertEquals(default_skill.content, SKILL_TEXT);
    assertEquals(default_skill.install_paths, [
      {
        harness: "opencode",
        path: "~/.config/opencode/skills/banq/SKILL.md",
      },
      { harness: "claude", path: "~/.claude/skills/banq/SKILL.md" },
      { harness: "agents", path: "~/.agents/skills/banq/SKILL.md" },
    ]);

    const named = await call_tool(client, "get_skill", { name: "banq" });
    assertEquals(named, default_skill);

    const result = await client.callTool({
      name: "get_skill",
      arguments: { name: "missing" },
    });
    assertEquals(result.isError, true);
    const structured = result.structuredContent as { reason?: string };
    assertEquals(structured.reason, "skill_not_found");
    const content = result.content as Array<{ type: string; text: string }>;
    assert(content[0].text.includes("banq"), "error must list valid names");
  });
});

Deno.test("mcp skills: tool catalogue matches TOOL_NAMES", async () => {
  await with_client(async (client) => {
    const { tools } = await client.listTools();
    assertEquals(tools.map((tool) => tool.name), [...TOOL_NAMES]);
  });
});
