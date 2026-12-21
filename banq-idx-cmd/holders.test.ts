import { assertEquals, assertRejects } from "@std/assert";

import { ArgumentError } from "../arg/types.ts";
import type { Config } from "../cfg/types.ts";
import {
  addr,
  B_POS_A,
  fixture_handlers,
  fixture_registry,
  RUN,
  S_POS_A,
  WAD,
  WRAPPER_A,
} from "../test/mcp/fixture.ts";
import {
  HolderTestProvider,
  transfer_log,
} from "../test/mcp/holder-provider.ts";
import { RoutescanHolderList } from "../banq-idx/holders/routescan.ts";
import { parse } from "./args.ts";
import { idx_context } from "./context.ts";
import { holders } from "./holders.ts";

const CONFIG: Config = {
  provider: { urls: ["https://rpc.example"] },
  contract_run: RUN,
  contracts: { caps: {}, pool_caps: {}, pools: {} },
};

function provider_for(
  target: string,
  to: bigint,
  value: bigint,
): HolderTestProvider {
  const provider = new HolderTestProvider(fixture_handlers(), 100, 10);
  provider.logs = [
    transfer_log({
      address: target,
      to: addr(to),
      value,
      block: 20,
    }),
  ];
  return provider;
}

function ctx_for(provider: HolderTestProvider) {
  return idx_context({
    network: "testnet",
    run: RUN,
    config: CONFIG,
    provider,
    cache_root: Deno.makeTempDirSync(),
    registry: () => Promise.resolve(fixture_registry()),
  });
}

Deno.test("idx holders: supply target returns snapshot metadata and rows", async () => {
  const provider = provider_for(addr(S_POS_A), 0x5001n, 1_000n * WAD);
  const ctx = ctx_for(provider);
  try {
    const sentinel = `${ctx.cache_root}/sentinel.json`;
    Deno.writeTextFileSync(sentinel, "do-not-touch");
    const listing_before = [...Deno.readDirSync(ctx.cache_root)]
      .map((entry) => entry.name)
      .sort();
    const result = await holders(
      ctx,
      parse([
        "holders",
        "APOW",
        "--mode",
        "supply",
        "--pool",
        "P000",
        "--limit",
        "10",
        "--page",
        "1",
      ]),
    );
    const data = result.data as {
      token: string;
      mode: string;
      wrapped: boolean;
      contract: string;
      pool: string;
      snapshot: {
        status: string;
        phase: string | null;
        holder_count: number | null;
        indexed_to: number | null;
        head_block: number | null;
      };
      total_supplied: { raw: string; value: string } | null;
      holders: { address: string; raw: string; value: string }[];
    };
    assertEquals(data.token, "APOW");
    assertEquals(data.mode, "supply");
    assertEquals(data.wrapped, false);
    assertEquals(data.pool, "P000");
    assertEquals(data.contract, addr(S_POS_A));
    assertEquals(data.snapshot.status, "ready");
    assertEquals(data.snapshot.phase, "ready");
    assertEquals(data.snapshot.holder_count, 1);
    assertEquals(data.snapshot.head_block, 100);
    assertEquals(data.holders.length, 1);
    assertEquals(data.holders[0].address, addr(0x5001n));
    assertEquals(data.holders[0].raw, (1_000n * WAD).toString());
    assertEquals(data.holders[0].value, "1000.0");
    assertEquals(data.total_supplied?.value, "1000.0");
    assertEquals(result.text.includes("holders=1"), true);
    assertEquals(Deno.readTextFileSync(sentinel), "do-not-touch");
    assertEquals(
      [...Deno.readDirSync(ctx.cache_root)]
        .map((entry) => entry.name)
        .sort(),
      listing_before,
    );
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

Deno.test("idx holders: uses Routescan when available", async () => {
  const provider = provider_for(addr(S_POS_A), 0x5001n, 1_000n * WAD);
  const routescan = new RoutescanHolderList({
    network: "testnet",
    chain_id: 43113,
    fetch: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            status: "1",
            result: [{
              TokenHolderAddress: addr(0x5001n),
              TokenHolderQuantity: (1_000n * WAD).toString(),
            }],
          }),
          { status: 200 },
        ),
      ),
  });
  const ctx = idx_context({
    network: "testnet",
    run: RUN,
    config: CONFIG,
    provider,
    cache_root: Deno.makeTempDirSync(),
    registry: () => Promise.resolve(fixture_registry()),
    routescan,
  });
  try {
    const result = await holders(
      ctx,
      parse([
        "holders",
        "APOW",
        "--mode",
        "supply",
        "--pool",
        "P000",
        "--limit",
        "10",
        "--page",
        "1",
      ]),
    );
    const data = result.data as {
      source: string;
      cached: boolean;
      partial: boolean;
      holders: { address: string; raw: string }[];
      snapshot: { status: string; partial: boolean };
    };
    assertEquals(data.source, "routescan");
    assertEquals(data.cached, false);
    assertEquals(data.partial, false);
    assertEquals(data.snapshot.status, "ready");
    assertEquals(data.holders.length, 1);
    assertEquals(data.holders[0].address, addr(0x5001n));
    assertEquals(data.holders[0].raw, (1_000n * WAD).toString());
    assertEquals(result.text.includes("source=routescan"), true);
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

Deno.test("idx holders: falls back to RPC when Routescan is unavailable", async () => {
  const provider = provider_for(addr(S_POS_A), 0x5001n, 1_000n * WAD);
  const routescan = new RoutescanHolderList({
    network: "testnet",
    chain_id: 43113,
    fetch: () => Promise.resolve(new Response("unavailable", { status: 503 })),
  });
  const ctx = idx_context({
    network: "testnet",
    run: RUN,
    config: CONFIG,
    provider,
    cache_root: Deno.makeTempDirSync(),
    registry: () => Promise.resolve(fixture_registry()),
    routescan,
  });
  try {
    const result = await holders(
      ctx,
      parse(["holders", "APOW", "--mode", "supply", "--pool", "P000"]),
    );
    const data = result.data as {
      source: string;
      snapshot: { status: string; holder_count: number | null };
      holders: { address: string }[];
    };
    assertEquals(data.source, "rpc");
    assertEquals(data.snapshot.status, "ready");
    assertEquals(data.snapshot.holder_count, 1);
    assertEquals(data.holders[0].address, addr(0x5001n));
    assertEquals(result.text.includes("source=rpc"), true);
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

Deno.test("idx holders: wrapped supply resolves wrapper target", async () => {
  const provider = provider_for(addr(WRAPPER_A), 0x5002n, 60n * WAD);
  const ctx = ctx_for(provider);
  try {
    const result = await holders(
      ctx,
      parse(["holders", "APOW", "--mode", "supply", "--wrapped"]),
    );
    const data = result.data as {
      contract: string;
      wrapped: boolean;
      holders: { address: string }[];
    };
    assertEquals(data.wrapped, true);
    assertEquals(data.contract, addr(WRAPPER_A));
    assertEquals(data.holders[0].address, addr(0x5002n));
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

Deno.test("idx holders: borrow mode resolves borrow position", async () => {
  const provider = provider_for(addr(B_POS_A), 0x5003n, 500n * WAD);
  const ctx = ctx_for(provider);
  try {
    const result = await holders(
      ctx,
      parse(["holders", "APOW", "--mode", "borrow"]),
    );
    const data = result.data as { contract: string; mode: string };
    assertEquals(data.mode, "borrow");
    assertEquals(data.contract, addr(B_POS_A));
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});

Deno.test("idx holders: validates wrapped/mode, limit, token and pool", async () => {
  const provider = provider_for(addr(S_POS_A), 0x5001n, 1_000n * WAD);
  const ctx = ctx_for(provider);
  try {
    await assertRejects(
      () =>
        holders(
          ctx,
          parse(["holders", "APOW", "--mode", "borrow", "--wrapped"]),
        ),
      ArgumentError,
      "--wrapped is only supported",
    );
    await assertRejects(
      () =>
        holders(
          ctx,
          parse(["holders", "APOW", "--mode", "supply", "--limit", "101"]),
        ),
      ArgumentError,
      "invalid limit",
    );
    await assertRejects(
      () => holders(ctx, parse(["holders", "--mode", "supply"])),
      ArgumentError,
      "token is required",
    );
    await assertRejects(
      () => holders(ctx, parse(["holders", "NOPE", "--mode", "supply"])),
      ArgumentError,
      "unknown token",
    );
    await assertRejects(
      () =>
        holders(
          ctx,
          parse(["holders", "APOW", "--mode", "supply", "--pool", "P999"]),
        ),
      ArgumentError,
      "unknown pool",
    );
  } finally {
    ctx.destroy();
    Deno.removeSync(ctx.cache_root, { recursive: true });
  }
});
