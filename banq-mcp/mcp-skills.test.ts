import { assert, assertEquals } from "@std/assert";
import { parse as parse_yaml } from "@std/yaml";
import { createHash } from "node:crypto";

import manifest from "../skills/manifest.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };
import { resolve_run_version } from "../arg/types.ts";
import { TOOL_NAMES } from "../banq-mcp-cmd/index.ts";
import { McpError } from "./mcp-errors.ts";
import { get_bundled_skill, list_bundled_skills } from "./mcp-skills.ts";

type Manifest = {
  schema: number;
  skills: Array<{
    name: string;
    path: string;
    description: string;
    default?: boolean;
  }>;
};

const SKILL_SIZE_LIMIT = 64 * 1024;

const TOOL_COUNT_WORDS: Record<string, number> = {
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
};

function frontmatter_of(markdown: string): Record<string, unknown> {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  assert(match, "skill is missing YAML frontmatter");
  const parsed = parse_yaml(match[1]);
  assert(
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed),
    "skill frontmatter is not a mapping",
  );
  return parsed as Record<string, unknown>;
}

Deno.test("mcp skills: manifest entries match embedded assets and frontmatter", () => {
  const source = manifest as Manifest;
  assertEquals(source.schema, 1);
  const names = source.skills.map((entry) => entry.name);
  assertEquals(new Set(names).size, names.length, "duplicate skill name");
  assertEquals(
    source.skills.filter((entry) => entry.default === true).length,
    1,
    "exactly one default skill required",
  );

  const skills = list_bundled_skills();
  assertEquals(skills.length, source.skills.length);
  for (const entry of source.skills) {
    const on_disk = Deno.readTextFileSync(`skills/${entry.path}`);
    const skill = skills.find((candidate) => candidate.name === entry.name);
    assert(skill, `missing bundled skill: ${entry.name}`);
    assertEquals(skill.path, entry.path);
    assertEquals(skill.description, entry.description);
    assertEquals(skill.content, on_disk);
    assertEquals(skill.mime_type, "text/markdown");
    assertEquals(skill.version, pkg.version);
    const bytes = new TextEncoder().encode(skill.content).length;
    assert(bytes > 0, `${entry.name} skill is empty`);
    assert(bytes <= SKILL_SIZE_LIMIT, `${entry.name} skill exceeds size limit`);
    const hash = createHash("sha256").update(skill.content).digest("hex");
    assertEquals(skill.sha256, hash);

    const frontmatter = frontmatter_of(skill.content);
    assertEquals(frontmatter.name, entry.name);
    assertEquals(frontmatter.description, entry.description);
  }
});

Deno.test("mcp skills: lookup resolves default and rejects unknown names", () => {
  const fallback = get_bundled_skill();
  assertEquals(fallback.name, "banq");
  assertEquals(fallback.default, true);
  assertEquals(get_bundled_skill("banq"), fallback);

  let thrown: unknown;
  try {
    get_bundled_skill("missing");
  } catch (e) {
    thrown = e;
  }
  assert(thrown instanceof McpError, "unknown skill must throw McpError");
  assertEquals(thrown.reason, "skill_not_found");
  assert(thrown.message.includes("banq"), "error must list valid names");
});

Deno.test("mcp skills: SKILL.md references and default run match implementation", () => {
  const skill = get_bundled_skill();
  const referenced = new Set<string>();
  for (
    const match of skill.content.matchAll(
      /tools\.banq\.([a-z_][a-z0-9_]*)/g,
    )
  ) {
    referenced.add(match[1]);
  }
  for (
    const match of skill.content.matchAll(/`((?:get|list)_[a-z0-9_]+)`/g)
  ) {
    referenced.add(match[1]);
  }
  assert(referenced.size > 0, "skill must reference at least one MCP tool");
  for (const name of referenced) {
    assert(
      (TOOL_NAMES as readonly string[]).includes(name),
      `SKILL.md references unknown tool: ${name}`,
    );
  }

  assertEquals(resolve_run_version(undefined), "v12a");
  assert(skill.content.includes("`v12a`"), "skill default run must be v12a");
  for (const network of ["mainnet", "testnet"]) {
    const config = parse_yaml(
      Deno.readTextFileSync(`yml/banq.${network}.yaml`),
    ) as { contract_run?: string };
    assertEquals(config.contract_run, "v12a", `${network} contract_run`);
  }

  const readme = Deno.readTextFileSync("README.md");
  for (
    const [label, text] of [["README.md", readme], [
      "SKILL.md",
      skill.content,
    ]] as const
  ) {
    for (
      const match of text.matchAll(
        /\b(eleven|twelve|thirteen|fourteen|fifteen|sixteen) tools\b/g,
      )
    ) {
      assertEquals(
        TOOL_COUNT_WORDS[match[1]],
        TOOL_NAMES.length,
        `${label} tool count`,
      );
    }
  }
});
