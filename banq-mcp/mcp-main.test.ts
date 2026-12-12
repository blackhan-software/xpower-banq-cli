import { assertEquals } from "@std/assert";
import { resolve_run_version } from "../arg/types.ts";
import { parse } from "./mcp-args.ts";
import {
  apply_mcp_env,
  holders_prewarm_enabled,
  resolve_mcp_bootstrap,
} from "./mcp-main.ts";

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
    "v11a",
  ]);
  assertEquals(opts.testnet, true);
  assertEquals(opts.rpc, ["https://a.example", "https://b.example"]);
  assertEquals(opts.run, "v11a");
});

Deno.test("mcp startup: run resolver is shared and case-insensitive", () => {
  assertEquals(resolve_run_version("V11B"), "v11b");
  assertEquals(resolve_run_version(undefined), "v11c");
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
