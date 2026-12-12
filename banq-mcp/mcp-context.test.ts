import { assert, assertEquals, assertRejects } from "@std/assert";
import { fileURLToPath } from "node:url";

import { resolveProviderUrls } from "../arg/opt-provider-url.ts";
import { load_config } from "../cfg/load.ts";
import { context, type McpContext, open_context } from "./mcp-context.ts";
import { error_message, error_reason, McpError } from "./mcp-errors.ts";
import { resolve_pool } from "../banq-mcp-cmd/tool/pool.ts";
import {
  CHAIN_ID,
  fixture_handlers,
  fixture_registry,
  FixtureProvider,
  RUN,
} from "../test/mcp/fixture.ts";
import { fake_rpc } from "../test/mcp/rpc.ts";

function fixture_context(): McpContext {
  return context({
    network: "testnet",
    chain_id: CHAIN_ID,
    run: RUN,
    provider: new FixtureProvider(fixture_handlers()),
    registry: () => Promise.resolve(fixture_registry()),
    timeout_ms: 5_000,
  });
}

Deno.test("mcp context: call rejects with timeout", async () => {
  const ctx = fixture_context();
  await assertRejects(
    () => ctx.call(() => new Promise<never>(() => {}), 10),
    McpError,
    "exceeded 10ms",
  );
});

Deno.test("mcp context: memo caches and clears on rejection", async () => {
  const ctx = fixture_context();
  let calls = 0;
  const first = await ctx.memo("key", () => {
    calls++;
    return Promise.resolve(1);
  });
  const second = await ctx.memo("key", () => {
    calls++;
    return Promise.resolve(2);
  });
  assertEquals(first, 1);
  assertEquals(second, 1);
  assertEquals(calls, 1);

  await assertRejects(() =>
    ctx.memo("key2", () => {
      calls++;
      return Promise.reject(new Error("boom"));
    })
  );
  const recovered = await ctx.memo("key2", () => {
    calls++;
    return Promise.resolve(3);
  });
  assertEquals(recovered, 3);
  assertEquals(calls, 3);
});

Deno.test("mcp context: provider failures map to rpc_unavailable and clip", () => {
  const e = new Error(
    `could not coalesce error: ${"x".repeat(2_000)}`,
  );
  assertEquals(error_reason(e), "rpc_unavailable");
  assert(error_message(e).length <= 512);
});

Deno.test("mcp context: unknown pool names the valid values", async () => {
  const ctx = fixture_context();
  await assertRejects(
    () => resolve_pool(ctx, "P999"),
    McpError,
    "P000",
  );
});

Deno.test("mcp context: open_context rejects a mismatched chain", async () => {
  const rpc = fake_rpc(1);
  try {
    await assertRejects(
      () =>
        open_context({
          network: "testnet",
          run: RUN,
          urls: [rpc.url],
        }),
      McpError,
      "expected 43113",
    );
  } finally {
    await rpc.shutdown();
  }
});

Deno.test("mcp context: open_context accepts the expected chain", async () => {
  const rpc = fake_rpc(CHAIN_ID);
  try {
    const ctx = await open_context({
      network: "testnet",
      run: RUN,
      urls: [rpc.url],
    });
    assertEquals(ctx.chain_id, CHAIN_ID);
    ctx.destroy();
  } finally {
    await rpc.shutdown();
  }
});

Deno.test("mcp context: mainnet uses the shared built-in RPC ring", () => {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(
    /[\\/]$/,
    "",
  );
  const config = load_config("mainnet", { local: false, base_dir: root });
  assertEquals(config.provider.urls, [
    "https://avalanche.publicnode.com",
    "https://api.avax.network/ext/bc/C/rpc",
  ]);
  assertEquals(
    resolveProviderUrls(["https://rpc.example/avax"], config.provider.urls),
    ["https://rpc.example/avax"],
  );
});
