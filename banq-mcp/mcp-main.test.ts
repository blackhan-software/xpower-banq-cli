import { assert, assertEquals } from "@std/assert";
import pkg from "../package.json" with { type: "json" };
import { resolve_run_version } from "../arg/types.ts";
import { parse } from "./mcp-args.ts";
import {
  apply_mcp_env,
  holders_prewarm_enabled,
  resolve_mcp_bootstrap,
} from "./mcp-main.ts";

function run_mcp_cli(args: string[]) {
  const env: Record<string, string> = {};
  for (const name of ["HOME", "DENO_DIR", "PATH"]) {
    const value = Deno.env.get(name);
    if (value !== undefined) env[name] = value;
  }
  return new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", "banq-mcp/mcp-main.ts", ...args],
    clearEnv: true,
    env,
    stdout: "piped",
    stderr: "piped",
  }).output();
}

function memory_env(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    get: (key: string) => store.get(key),
    set: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

function write_configs(dir: string): void {
  Deno.mkdirSync(`${dir}/yml`, { recursive: true });
  Deno.writeTextFileSync(
    `${dir}/yml/banq.testnet.yaml`,
    [
      "provider:",
      '  urls: ["https://base.example"]',
      "contract_run: v11c",
      "accounts:",
      '  private_key: "0xbase"',
      "  hd_path: \"m/44'/60'/0'/0/0\"",
      "contracts:",
      "  caps:",
      '    v11c: "0x0000000000000000000000000000000000000001"',
      "  pools: {}",
      "",
    ].join("\n"),
  );
  Deno.writeTextFileSync(
    `${dir}/yml/banq.testnet.local.yaml`,
    [
      "provider:",
      '  urls: ["https://local.example"]',
      "",
    ].join("\n"),
  );
}

Deno.test("mcp startup: flags parse rpc repeats and run", () => {
  const opts = parse([
    "--testnet",
    "--rpc",
    "https://a.example",
    "--rpc=https://b.example",
    "--run",
    "v12a",
  ]);
  assertEquals(opts.testnet, true);
  assertEquals(opts.rpc, ["https://a.example", "https://b.example"]);
  assertEquals(opts.run, "v12a");
});

Deno.test("mcp startup: run resolver is shared and case-insensitive", () => {
  assertEquals(resolve_run_version("V11B"), "v11b");
  assertEquals(resolve_run_version(undefined), "v12a");
});

Deno.test("mcp startup: local overlay, flags and safe env apply", async () => {
  const dir = await Deno.makeTempDir();
  try {
    write_configs(dir);
    const env = memory_env();
    const opts = parse([
      "--testnet",
      "--run",
      "v11b",
      "--rpc",
      "https://rpc.example/avax",
    ]);
    const { network, runtime } = resolve_mcp_bootstrap(opts, {
      local: true,
      base_dir: dir,
      env,
    });
    assertEquals(network, "testnet");
    assertEquals(runtime.run, "v11b");
    assertEquals(runtime.urls, ["https://rpc.example/avax"]);
    assertEquals(runtime.config.provider.urls, ["https://local.example"]);
    assertEquals(runtime.values.PRIVATE_KEY, "0xbase");

    apply_mcp_env(runtime, env);
    assertEquals(env.get("CONTRACT_RUN"), "v11b");
    assertEquals(env.get("PROVIDER_URL"), "https://rpc.example/avax");
    assertEquals(
      env.get("CAPS_ADDRESS_v11c"),
      "0x0000000000000000000000000000000000000001",
    );
    assertEquals(env.get("PRIVATE_KEY"), undefined);
    assertEquals(env.get("HD_PATH"), undefined);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("mcp startup: holders prewarm opt-out env", () => {
  assertEquals(holders_prewarm_enabled(memory_env()), true);
  for (const value of ["0", "false", "OFF", "no"]) {
    assertEquals(
      holders_prewarm_enabled(memory_env({ BANQ_MCP_HOLDERS_PREWARM: value })),
      false,
    );
  }
  assertEquals(
    holders_prewarm_enabled(memory_env({ BANQ_MCP_HOLDERS_PREWARM: "1" })),
    true,
  );
});

Deno.test("mcp startup: skill flags parse with optional print name", () => {
  const bare = parse(["--print-skill"]);
  assertEquals(bare.print_skill, "");
  const named = parse(["--print-skill", "banq"]);
  assertEquals(named.print_skill, "banq");
  const inline = parse(["--print-skill=banq"]);
  assertEquals(inline.print_skill, "banq");
  const listed = parse(["--list-skills"]);
  assertEquals(listed.list_skills, true);
});

Deno.test("mcp cli: --list-skills uses stderr and exits 0 without config", async () => {
  const output = await run_mcp_cli(["--list-skills"]);
  assertEquals(output.code, 0);
  assertEquals(new TextDecoder().decode(output.stdout), "");
  const stderr = new TextDecoder().decode(output.stderr).trimEnd();
  const lines = stderr.split("\n");
  assertEquals(lines.length, 1);
  const [name, version, description] = lines[0].split("\t");
  assertEquals(name, "banq");
  assertEquals(version, pkg.version);
  assert(description.length > 0);
});

Deno.test("mcp cli: --print-skill writes exact bytes to stdout", async () => {
  const expected = Deno.readFileSync("skills/banq/SKILL.md");
  const output = await run_mcp_cli(["--print-skill", "banq"]);
  assertEquals(output.code, 0);
  assertEquals(output.stdout, expected);
  assertEquals(new TextDecoder().decode(output.stderr), "");
});

Deno.test("mcp cli: --print-skill defaults to the default skill", async () => {
  const expected = Deno.readFileSync("skills/banq/SKILL.md");
  const output = await run_mcp_cli(["--print-skill"]);
  assertEquals(output.code, 0);
  assertEquals(output.stdout, expected);
  assertEquals(new TextDecoder().decode(output.stderr), "");
});

Deno.test("mcp cli: unknown skill exits 2 with valid names on stderr", async () => {
  const output = await run_mcp_cli(["--print-skill", "missing"]);
  assertEquals(output.code, 2);
  assertEquals(new TextDecoder().decode(output.stdout), "");
  const stderr = new TextDecoder().decode(output.stderr);
  assert(stderr.includes("banq"), "stderr must list valid skill names");
});

Deno.test("mcp cli: conflicting skill flags exit 2", async () => {
  for (
    const args of [
      ["--print-skill", "--list-skills"],
      ["--list-skills", "--testnet"],
      ["--print-skill", "banq", "--rpc", "https://rpc.example"],
    ]
  ) {
    const output = await run_mcp_cli(args);
    assertEquals(output.code, 2, args.join(" "));
    assertEquals(new TextDecoder().decode(output.stdout), "");
    assert(new TextDecoder().decode(output.stderr).length > 0);
  }
});
