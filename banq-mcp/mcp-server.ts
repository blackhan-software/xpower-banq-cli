import { McpServerImpl, type McpServerType } from "./mcp-sdk.ts";

import pkg from "../package.json" with { type: "json" };
import type { McpContext } from "./mcp-context.ts";
import {
  list_bundled_skills,
  skill_resource_uri,
  SKILLS_INDEX_URI,
} from "./mcp-skills.ts";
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
  register_skills(server);
  register_tools(server, ctx);
  return server;
}

function register_skills(server: McpServerType): void {
  const skills = list_bundled_skills();
  server.registerResource(
    "skills",
    SKILLS_INDEX_URI,
    {
      title: "Bundled skills",
      description: "JSON index of bundled banq-mcp harness skills.",
      mimeType: "application/json",
    },
    () => ({
      contents: [
        {
          uri: SKILLS_INDEX_URI,
          mimeType: "application/json",
          text: JSON.stringify(
            skills.map((skill) => ({
              name: skill.name,
              description: skill.description,
              uri: skill_resource_uri(skill),
              version: skill.version,
              sha256: skill.sha256,
            })),
            null,
            2,
          ),
        },
      ],
    }),
  );
  for (const skill of skills) {
    const uri = skill_resource_uri(skill);
    server.registerResource(
      `skill-${skill.name}`,
      uri,
      {
        title: `Bundled skill: ${skill.name}`,
        description: skill.description,
        mimeType: skill.mime_type,
      },
      () => ({
        contents: [
          {
            uri,
            mimeType: skill.mime_type,
            text: skill.content,
          },
        ],
      }),
    );
  }
}
