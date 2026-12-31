import pkg from "../package.json" with { type: "json" };
import { get_bundled_skill } from "../banq-mcp/mcp-skills.ts";
import { define_tool } from "./tool/define.ts";
import { render_get_skill } from "./prompts/summary.ts";

/**
 * `get_skill` — return a bundled harness skill and static install paths.
 */
export function get_skill(args: { name?: string }) {
  const skill = get_bundled_skill(args.name);
  return {
    name: skill.name,
    description: skill.description,
    version: skill.version,
    server_version: pkg.version,
    sha256: skill.sha256,
    mime_type: skill.mime_type,
    content: skill.content,
    install_paths: [
      {
        harness: "opencode",
        path: `~/.config/opencode/skills/${skill.name}/SKILL.md`,
      },
      {
        harness: "claude",
        path: `~/.claude/skills/${skill.name}/SKILL.md`,
      },
      {
        harness: "agents",
        path: `~/.agents/skills/${skill.name}/SKILL.md`,
      },
    ],
  };
}

export const get_skill_tool = define_tool({
  run: (_ctx, args: { name?: string }) => get_skill(args),
  render: render_get_skill,
});
