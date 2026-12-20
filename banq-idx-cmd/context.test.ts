import { assertEquals } from "@std/assert";
import { parse } from "./args.ts";
import {
  apply_idx_env,
  IDX_CHAIN_ID,
  resolve_idx_bootstrap,
} from "./context.ts";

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

Deno.test("idx startup: resolves local overlay, flags, rpc and run", async () => {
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
    const { network, runtime } = resolve_idx_bootstrap(opts, {
      local: true,
      base_dir: dir,
      env,
    });
    assertEquals(network, "testnet");
    assertEquals(runtime.run, "v11b");
    assertEquals(runtime.urls, ["https://rpc.example/avax"]);
    assertEquals(runtime.config.provider.urls, ["https://local.example"]);
    apply_idx_env(runtime, env);
    assertEquals(env.get("CONTRACT_RUN"), "v11b");
    assertEquals(env.get("PROVIDER_URL"), "https://rpc.example/avax");
    assertEquals(env.get("PRIVATE_KEY"), undefined);
    assertEquals(env.get("HD_PATH"), undefined);
    assertEquals(IDX_CHAIN_ID.testnet, 43113);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("idx startup: BANQ_IDX_NETWORK selects the network", () => {
  const dir = Deno.makeTempDirSync();
  try {
    write_configs(dir);
    const opts = parse(["status"]);
    const { network } = resolve_idx_bootstrap(opts, {
      local: true,
      base_dir: dir,
      env: memory_env({ BANQ_IDX_NETWORK: "testnet" }),
    });
    assertEquals(network, "testnet");
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});
