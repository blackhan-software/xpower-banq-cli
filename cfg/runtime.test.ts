import { assertEquals } from "@std/assert";
import { apply_config_defaults } from "./runtime.ts";

Deno.test("config defaults: preserve env, merge local overlay", async () => {
  const dir = await Deno.makeTempDir();
  try {
    Deno.mkdirSync(`${dir}/yml`, { recursive: true });
    Deno.writeTextFileSync(
      `${dir}/yml/banq.mainnet.yaml`,
      [
        "provider:",
        '  urls: ["https://base.example"]',
        "contract_run: v11c",
        "contracts:",
        "  caps:",
        '    v11c: "0x0000000000000000000000000000000000000001"',
        "  pools: {}",
        "",
      ].join("\n"),
    );
    Deno.writeTextFileSync(
      `${dir}/yml/banq.mainnet.local.yaml`,
      [
        "provider:",
        '  urls: ["https://local.example"]',
        "",
      ].join("\n"),
    );

    const store = new Map<string, string>([
      ["PROVIDER_URL", "https://shell.example"],
    ]);
    const env = {
      get: (key: string) => store.get(key),
      set: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    const values = apply_config_defaults("mainnet", {
      base_dir: dir,
      local: true,
      env,
    });
    assertEquals(values.PROVIDER_URL, "https://local.example");
    assertEquals(store.get("PROVIDER_URL"), "https://shell.example");
    assertEquals(store.get("CONTRACT_RUN"), "v11c");
    assertEquals(
      store.get("CAPS_ADDRESS_v11c"),
      "0x0000000000000000000000000000000000000001",
    );

    const base_store = new Map<string, string>();
    const base_values = apply_config_defaults("mainnet", {
      base_dir: dir,
      local: false,
      env: {
        get: (key: string) => base_store.get(key),
        set: (key: string, value: string) => {
          base_store.set(key, value);
        },
      },
    });
    assertEquals(base_values.PROVIDER_URL, "https://base.example");
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});
