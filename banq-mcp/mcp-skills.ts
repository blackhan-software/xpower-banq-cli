import { createHash } from "node:crypto";

import manifest from "../skills/manifest.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };
import banq_skill from "../skills/banq/SKILL.md" with { type: "text" };
import { McpError } from "./mcp-errors.ts";

export type BundledSkill = {
  name: string;
  description: string;
  path: string;
  mime_type: "text/markdown";
  content: string;
  sha256: string;
  version: string;
  default: boolean;
};

type SkillManifest = {
  schema: number;
  skills: Array<{
    name: string;
    path: string;
    description: string;
    default?: boolean;
  }>;
};

export const SKILLS_INDEX_URI = "banq://skills";

/** Compile-time embedded skill assets keyed by manifest path. */
const SKILL_ASSETS: Record<string, string> = {
  "banq/SKILL.md": banq_skill,
};

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function load_skills(): BundledSkill[] {
  const source = manifest as SkillManifest;
  return source.skills.map((entry) => {
    const content = SKILL_ASSETS[entry.path];
    if (content === undefined) {
      throw new Error(`bundled skill asset missing: ${entry.path}`);
    }
    return {
      name: entry.name,
      description: entry.description,
      path: entry.path,
      mime_type: "text/markdown",
      content,
      sha256: sha256(content),
      version: pkg.version,
      default: entry.default === true,
    };
  });
}

const SKILLS = load_skills();

export function skill_resource_uri(skill: BundledSkill): string {
  return `${SKILLS_INDEX_URI}/${skill.path}`;
}

export function list_bundled_skills(): BundledSkill[] {
  return [...SKILLS];
}

export function get_bundled_skill(name?: string): BundledSkill {
  const skill = name === undefined
    ? SKILLS.find((entry) => entry.default)
    : SKILLS.find((entry) => entry.name === name);
  if (skill === undefined) {
    const valid = SKILLS.map((entry) => entry.name).join(", ");
    const label = name === undefined ? "" : `: ${name}`;
    throw new McpError(
      "skill_not_found",
      `unknown skill${label} (valid: ${valid})`,
    );
  }
  return skill;
}
