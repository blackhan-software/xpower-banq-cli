import { assertEquals } from "@std/assert";
import { save_cache } from "../banq-idx/acma/acma-cache.ts";
import type { Config } from "../cfg/types.ts";
import {
  addr,
  CHAIN_ID,
  fixture_handlers,
  FixtureProvider,
  HEIGHT,
  RUN,
} from "../test/mcp/fixture.ts";
import { parse } from "./args.ts";
import { idx_context } from "./context.ts";
import { status } from "./status.ts";

const CONFIG: Config = {
  provider: { urls: ["https://user:secret@rpc.example/avax?key=1"] },
  contract_run: RUN,
  contracts: { caps: {}, pool_caps: {}, pools: {} },
};

Deno.test("idx status: reports provider and valid/invalid cache entries", async () => {
  const root = Deno.makeTempDirSync();
  try {
    save_cache(CHAIN_ID, addr(0x1234n), 10, 20, [], root);
    Deno.writeTextFileSync(`${root}/${CHAIN_ID}-0xbad.json`, "{oops");
    const valid_file = `${root}/${CHAIN_ID}-${addr(0x1234n)}.json`;
    const bad_file = `${root}/${CHAIN_ID}-0xbad.json`;
    const valid_before = Deno.readTextFileSync(valid_file);
    const bad_before = Deno.readTextFileSync(bad_file);
    const listing_before = [...Deno.readDirSync(root)]
      .map((entry) => entry.name)
      .sort();
    const provider = new FixtureProvider(fixture_handlers(), HEIGHT);
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider,
      provider_urls: CONFIG.provider.urls,
      cache_root: root,
    });
    const result = await status(ctx, parse(["status"]));
    const data = result.data as {
      provider: { ok: boolean; head_block: number; urls: string[] };
      cache: { entries: { valid: boolean }[]; valid: number; invalid: number };
      state_scope: string;
    };
    assertEquals(data.provider.ok, true);
    assertEquals(data.provider.head_block, HEIGHT);
    assertEquals(data.provider.urls, ["https://rpc.example/avax"]);
    assertEquals(data.cache.valid, 1);
    assertEquals(data.cache.invalid, 1);
    assertEquals(data.state_scope, "disk-cache-and-rpc");
    assertEquals(result.text.includes("1 valid, 1 invalid"), true);
    assertEquals(result.text.includes("INVALID"), true);
    assertEquals(Deno.readTextFileSync(valid_file), valid_before);
    assertEquals(Deno.readTextFileSync(bad_file), bad_before);
    assertEquals(
      [...Deno.readDirSync(root)].map((entry) => entry.name).sort(),
      listing_before,
    );
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx status: reports provider failure without throwing", async () => {
  class FailProvider extends FixtureProvider {
    override getBlockNumber(): Promise<number> {
      return Promise.reject(new Error("rpc down"));
    }
  }
  const root = Deno.makeTempDirSync();
  try {
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider: new FailProvider(fixture_handlers()),
      provider_urls: CONFIG.provider.urls,
      cache_root: root,
    });
    const result = await status(ctx, parse(["status"]));
    const data = result.data as {
      provider: { ok: boolean; error: { message: string } | null };
    };
    assertEquals(data.provider.ok, false);
    assertEquals(data.provider.error?.message, "rpc down");
    assertEquals(result.exit_code, undefined);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});
