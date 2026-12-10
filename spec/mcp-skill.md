# MCP-SKILL — Bundled Skill Delivery

> **Status:** proposed · **Requires:** MCP-A · **Unlocks:** —
> **Authority delta:** none — skills are static documentation embedded in the binary; no new chain, filesystem, or signing capability.

## 1. Goal and non-goals

**Goal.** Ship the `@banq` harness skill (and future skill sets) as part of the `banq-mcp` repository and binary, so an AI harness can discover and install it directly from the MCP server without relying on an out-of-band file:

- one source of truth for `SKILL.md` inside `xpower-banq-cli`, versioned with the server;
- read-only MCP exposure via resources and a `get_skill` tool;
- no-permission CLI flags (`--list-skills`, `--print-skill`) for one-line installation;
- drift detection in CI so the skill's tool/scope instructions cannot diverge from `TOOL_NAMES` and defaults.

**Non-goals (first iteration).**

- No standard cross-harness "install into harness" MCP primitive exists; the server does not write into harness config directories. `banq-mcp` remains compiled without `--allow-write` (see README security posture).
- No runtime fetching of skills from the network.
- No automatic modification of user config from `npm postinstall` (can be added later as an opt-in helper).
- No mutation of skill content (no injected headers/version stamps inside `SKILL.md`).

## 2. Threat-model delta

| Mode | Consequence | Control |
|---|---|---|
| Malicious/tampered skill served to agent | Agent follows injected instructions | Skills are compile-time embedded in the released binary; no network fetch, no disk lookup at runtime |
| Path traversal via skill name | Reading arbitrary files | Skill registry is a fixed in-memory map keyed by manifest name; unknown names rejected with valid-name list |
| Oversized payload | MCP/harness memory blowup | Fixed small set of embedded files; `get_skill` response bounded; resource MIME `text/markdown` |
| Prompt injection via tool output into skill flow | Agent misuses protocol data | Skill is static guidance only; tools remain read-only (MCP-A); skill never instructs signing or secret handling |
| stdout contamination | JSON-RPC parse failure | `--print-skill` writes skill content to stdout only in non-server mode; server mode keeps stdout JSON-RPC-only; covered by stdout purity test |
| Skill/server drift | Agent calls removed/renamed tools | CI test validates referenced tool names against `TOOL_NAMES`; bundled version equals `package.json` |

## 3. Repository layout

Add at repo root:

```
skills/
  manifest.json
  banq/
    SKILL.md
```

- `skills/banq/SKILL.md` — initial content copied from `/home/tux/.config/opencode/skills/banq/SKILL.md`.
- `skills/manifest.json` — machine-readable index:

```json
{
  "schema": 1,
  "skills": [
    {
      "name": "banq",
      "path": "banq/SKILL.md",
      "description": "XPower Banq protocol analysis skill (v12a default)",
      "default": true
    }
  ]
}
```

- Frontmatter `name`/`description` in each `SKILL.md` must match the manifest entry (test-enforced).
- Harness-specific metadata (`metadata.opencode/slash: "true"`) may remain in `banq/SKILL.md`; it is inert for other harnesses. If future harnesses need divergent frontmatter, add `skills/<name>/variants/<harness>.md` in a later spec, not now.

## 4. Implementation

### 4.1 Embedded skill registry — `banq-mcp/mcp-skills.ts` (new)

- Import `skills/manifest.json` and `skills/*/SKILL.md` as text assets at compile time:
  - preferred: Deno static text imports (`with { type: "text" }`) / JSON import;
  - if standalone builds do not embed static assets reliably, add `--include skills/**` to every `build-banq-mcp-*` task in `deno.json` and load via `Deno.readTextFile(new URL("../skills/...", import.meta.url))`; pick whichever is verified in the compiled binary.
- Export a typed registry:
  ```ts
  export type BundledSkill = {
    name: string;
    description: string;
    path: string;
    mime_type: "text/markdown";
    content: string;
    sha256: string;
    version: string; // package.json version
    default: boolean;
  };
  export function list_bundled_skills(): BundledSkill[];
  export function get_bundled_skill(name?: string): BundledSkill; // default → manifest default
  ```
- Compute `sha256` at startup or compile time (using existing crypto utilities if present; otherwise `node:crypto` / WebCrypto).
- Errors: `skill_not_found` with the list of valid names; no filesystem access.

### 4.2 MCP resources — `banq-mcp/mcp-server.ts`

- Register (SDK `McpServer.registerResource`):
  - `banq://skills` — JSON index (`mimeType: application/json`) listing `{name, description, uri, version, sha256}`.
  - `banq://skills/banq/SKILL.md` (one per manifest entry) — raw markdown content, `mimeType: text/markdown`.
- Resource reads are pure, synchronous registry lookups.
- Server capability advertisement includes `resources` when registered; verify with existing test client.

### 4.3 MCP tool — `banq-mcp-cmd/get-skill.ts` (new) and `banq-mcp-cmd/index.ts`

- Add tool `get_skill`:

| Field | Value |
|---|---|
| Input | `{ name?: string }` — omitted selects the manifest default (`banq`); unknown name returns an actionable error listing valid names |
| Output (JSON) | `{ name, description, version, server_version, sha256, mime_type, content, install_paths }` |
| `install_paths` | static suggestions only: `[{ harness: "opencode", path: "~/.config/opencode/skills/<name>/SKILL.md" }, { harness: "claude", path: "~/.claude/skills/<name>/SKILL.md" }, { harness: "agents", path: "~/.agents/skills/<name>/SKILL.md" }]` |
| Annotations | same `READ_ONLY` object as other tools |
| Description | "Return a bundled harness skill (Markdown) and installation paths. Defaults to the `banq` skill." |

- Add `"get_skill"` to `TOOL_NAMES` (14 → 15 tools); keep ordering consistent with existing registry.
- The tool returns content only; it does not write files. An agent/harness with file tools can install it from the tool result; hosts with resource support can read `banq://skills/...` directly.

### 4.4 CLI flags — `banq-mcp/mcp-args.ts`, `banq-mcp/mcp-main.ts`, `banq-mcp/mcp-help.ts`

- Add flags (handled before bootstrap; no network/context needed):
  - `--list-skills` → prints one line per skill to **stderr** (`name<TAB>version<TAB>description`), matching `--list-tools`/`--version` diagnostic convention; exit 0.
  - `--print-skill [name]` (default `banq`) → prints raw `SKILL.md` bytes to **stdout** (no trailing additions), diagnostics only to stderr; unknown name → stderr with valid names, exit 2.
  - Reject combining `--print-skill` with `--list-skills` or server-only options that conflict; `--print-skill` exits before opening RPC context.
- Help text documents:
  ```
  --list-skills             list bundled harness skills (stderr), then exit
  --print-skill [name]      print a bundled skill's SKILL.md to stdout, then exit
  ```
  and the install example:
  ```sh
  mkdir -p ~/.config/opencode/skills/banq
  banq-mcp --print-skill banq > ~/.config/opencode/skills/banq/SKILL.md
  ```
- Do not add filesystem write capability to the binary.

### 4.5 Optional prompt (low priority)

- Register MCP prompt `banq` returning the skill content/instructions for hosts that surface MCP prompts. Ship only if tests confirm it does not alter existing initialize/tools behavior; otherwise defer to a follow-up.

## 5. Versioning and freshness

- Bundled skill version = `package.json` `version` (already synced into `deno.json` by `npm/sync-version.ts`); release bumps cover skill changes.
- `get_skill` and resource listing expose `sha256` and `server_version`; an installed copy can be compared against the server's hash to detect staleness.
- No mutable external skill source; binary release is the trust anchor.

## 6. Tests

1. **Registry/unit — `banq-mcp/mcp-skills.test.ts`**
   - manifest parses; every referenced path exists; no duplicate names; exactly one `default: true`;
   - SKILL.md frontmatter `name`/`description` match manifest; content non-empty and under a fixed size bound (e.g. 64 KiB);
   - `sha256` matches content; `get_bundled_skill()` default/unknown behavior.
2. **Drift guard — `skills/skills.test.ts` (or in above)**
   - every ``tools.banq.<name>`` / bare tool identifier mentioned in `SKILL.md` exists in `TOOL_NAMES`;
   - skill's default run (`v12a`) matches implementation/config default;
   - tool count reference in README/skill (if stated) matches `TOOL_NAMES.length`.
3. **MCP integration — `test/mcp/skills.test.ts`** (reuse `test/mcp/client.ts`)
   - `resources/list` includes `banq://skills` and `banq://skills/banq/SKILL.md`;
   - `resources/read` returns byte-identical `skills/banq/SKILL.md`;
   - `tools/call get_skill` default and named return expected fields; unknown name returns `skill_not_found` with valid names;
   - `TOOL_NAMES` / `tools/list` still match `--list-tools`;
   - stdout purity unchanged in server mode.
4. **CLI — `banq-mcp/mcp-main.test.ts`**
   - `--list-skills` exit 0 on stderr only;
   - `--print-skill` stdout equals file bytes, empty stderr on success, exit 2 on unknown name;
   - flags work without RPC env/config.
5. **Build**
   - extend build smoke check (CI or local test) to run compiled `dist/banq-mcp.* --print-skill banq` and compare hash with `skills/banq/SKILL.md`, proving compile-time embedding.

## 7. Documentation

- `README.md`:
  - update MCP tool count/description (14 → 15, add `get_skill`);
  - new section **Installing the banq skill**: OpenCode path/command, generic agent prompt ("call `get_skill` and save to `~/.config/opencode/skills/banq/SKILL.md`"), resource URIs, `--print-skill`/`--list-skills`;
  - note server remains read-only and the skill file is optional for non-MCP use.
- `RELEASE.md`: one line under the MCP install section showing `--print-skill` usage.
- `spec/mcp-a.md`: update tool count and cross-reference `spec/mcp-skill.md`.
- `AGENTS.md` (repo root): mention `skills/` source of truth and that edits to the installed OpenCode copy must be upstreamed to `skills/banq/SKILL.md`.

## 8. Rollout checklist

1. Add `skills/manifest.json` and `skills/banq/SKILL.md` (copy current installed skill; strip any machine-specific paths if present).
2. Implement `banq-mcp/mcp-skills.ts` (registry + hashing + manifest parsing).
3. Register resources in `banq-mcp/mcp-server.ts`.
4. Add `get_skill` in `banq-mcp-cmd/get-skill.ts` + register in `banq-mcp-cmd/index.ts` + `TOOL_NAMES`.
5. Add CLI flags and help in `banq-mcp/mcp-args.ts`, `mcp-main.ts`, `mcp-help.ts`.
6. Add tests (§6); ensure `npm run test:mcp` and `deno task build-banq-mcp` pass.
7. Update docs (§7).
8. Commit as one change; no release-version bump in this spec beyond normal release flow.
