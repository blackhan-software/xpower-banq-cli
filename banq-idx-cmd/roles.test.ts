import { assertEquals, assertRejects } from "@std/assert";
import { ethers } from "ethers";

import { ArgumentError } from "../arg/types.ts";
import { acma_abi } from "../contract/abi/abis.ts";
import { list_acma_cache, save_cache } from "../banq-idx/acma/acma-cache.ts";
import type { Config } from "../cfg/types.ts";
import {
  ACMA,
  addr,
  fixture_handlers,
  FixtureProvider,
  POOL,
  RUN,
} from "../test/mcp/fixture.ts";
import { event_log, EventTestProvider } from "../test/mcp/event-provider.ts";
import { parse } from "./args.ts";
import { idx_context } from "./context.ts";
import { roles } from "./roles.ts";

const CONFIG: Config = {
  provider: { urls: ["https://rpc.example"] },
  contract_run: RUN,
  contracts: { caps: {}, pool_caps: {}, pools: {} },
};

function acma_provider(head = 100): EventTestProvider {
  const provider = new EventTestProvider(fixture_handlers(), head);
  const iface = new ethers.Interface(acma_abi(RUN));
  provider.logs = [
    event_log({
      address: addr(ACMA),
      interface: iface,
      event: "RoleLabel",
      args: [10n, "MY_ROLE"],
      block: 50,
    }),
  ];
  return provider;
}

Deno.test("idx roles: scans, reconstructs state and writes cache", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const provider = acma_provider();
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider,
      cache_root: root,
      registry: () => Promise.reject(new Error("registry not needed")),
    });
    const result = await roles(
      ctx,
      parse([
        "roles",
        "--acma",
        addr(ACMA),
        "--from-block",
        "40",
        "--to-block",
        "100",
      ]),
    );
    const data = result.data as {
      acma: string;
      events_count: number;
      role_count: number;
      roles: { label: string }[];
      cache_before: unknown;
      cache_after: { from_block: number; to_block: number; events: number };
    };
    assertEquals(data.acma, addr(ACMA));
    assertEquals(data.events_count, 1);
    assertEquals(data.cache_before, null);
    assertEquals(data.cache_after.from_block, 40);
    assertEquals(data.cache_after.to_block, 100);
    assertEquals(data.roles.some((role) => role.label === "MY_ROLE"), true);
    assertEquals(data.role_count >= 3, true);
    const files = list_acma_cache(root, 43113);
    assertEquals(files.length, 1);
    assertEquals(files[0].valid, true);
    assertEquals(result.text.includes("cache after: 40..100"), true);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx roles: empty incremental range advances cache coverage", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const acma = addr(ACMA);
    save_cache(43113, acma, 40, 100, [{
      block: 50,
      logIndex: 0,
      txHash: `0x${"aa".repeat(32)}`,
      kind: "labeled",
      roleId: 10n,
      label: "MY_ROLE",
    }], root);
    const provider = acma_provider(120);
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider,
      cache_root: root,
      registry: () => Promise.reject(new Error("registry not needed")),
    });
    const result = await roles(
      ctx,
      parse([
        "roles",
        "--acma",
        acma,
        "--to-block",
        "120",
      ]),
    );
    const data = result.data as {
      events_count: number;
      cache_before: { to_block: number };
      cache_after: { from_block: number; to_block: number; events: number };
    };
    assertEquals(provider.log_ranges, [{ from: 101, to: 120 }]);
    assertEquals(data.cache_before.to_block, 100);
    assertEquals(data.cache_after.from_block, 40);
    assertEquals(data.cache_after.to_block, 120);
    assertEquals(data.cache_after.events, 1);
    assertEquals(data.events_count, 1);
    assertEquals(result.text.includes("cache after: 40..120"), true);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx roles: --no-cache scans without writing cache", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider: acma_provider(),
      cache_root: root,
    });
    const result = await roles(
      ctx,
      parse([
        "roles",
        "--acma",
        addr(ACMA),
        "--from-block",
        "40",
        "--to-block",
        "100",
        "--no-cache",
      ]),
    );
    const data = result.data as { cache_after: unknown; events_count: number };
    assertEquals(data.events_count, 1);
    assertEquals(data.cache_after, null);
    assertEquals(list_acma_cache(root).length, 0);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx roles: resolves ACMA from pool authority", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const provider = new FixtureProvider(fixture_handlers(), 100);
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider,
      cache_root: root,
      registry: () =>
        Promise.resolve({
          tokens: new Map(),
          byAddress: new Map(),
          oracles: new Map(),
          acma: BigInt(addr(ACMA)),
          pools: new Map([["P000", BigInt(addr(POOL))]]),
          caps: 0n,
        }),
    });
    const result = await roles(
      ctx,
      parse([
        "roles",
        "--pool",
        "P000",
        "--from-block",
        "40",
        "--to-block",
        "100",
      ]),
    );
    const data = result.data as { acma: string; pool: string | null };
    assertEquals(data.acma, addr(ACMA));
    assertEquals(data.pool, "P000");
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx roles: rejects invalid requested ranges", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider: acma_provider(),
      cache_root: root,
    });
    const base = parse([
      "roles",
      "--acma",
      addr(ACMA),
      "--from-block",
      "40",
      "--to-block",
      "100",
    ]);
    await assertRejects(
      () => roles(ctx, { ...base, from_block: 101, to_block: 100 }),
      ArgumentError,
      "from-block",
    );
    await assertRejects(
      () => roles(ctx, { ...base, max_blocks: 0 }),
      ArgumentError,
      "max-blocks",
    );
    await assertRejects(
      () => roles(ctx, { ...base, to_block: -1 }),
      ArgumentError,
      "to-block",
    );
    assertEquals(list_acma_cache(root).length, 0);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx roles: corrupt cache is ignored and rebuilt", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const acma = addr(ACMA);
    Deno.writeTextFileSync(
      `${root}/43113-${acma}.json`,
      JSON.stringify({
        chainId: 43113,
        acma,
        fromBlock: 100,
        toBlock: 40,
        events: [{ block: 50, logIndex: 0, txHash: "0xaa", kind: "bogus" }],
      }),
    );
    const provider = acma_provider();
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider,
      cache_root: root,
      registry: () => Promise.reject(new Error("registry not needed")),
    });
    const result = await roles(
      ctx,
      parse([
        "roles",
        "--acma",
        acma,
        "--from-block",
        "40",
        "--to-block",
        "100",
      ]),
    );
    const data = result.data as {
      events_count: number;
      cache_after: { from_block: number; to_block: number; events: number };
    };
    assertEquals(data.events_count, 1);
    assertEquals(data.cache_after.from_block, 40);
    assertEquals(data.cache_after.to_block, 100);
    assertEquals(data.cache_after.events, 1);
    const files = list_acma_cache(root, 43113);
    assertEquals(files.length, 1);
    assertEquals(files[0].valid, true);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx roles: rejects unknown pool and invalid acma", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: CONFIG,
      provider: new FixtureProvider(fixture_handlers()),
      cache_root: root,
      registry: () =>
        Promise.resolve({
          tokens: new Map(),
          byAddress: new Map(),
          oracles: new Map(),
          acma: 0n,
          pools: new Map(),
          caps: 0n,
        }),
    });
    await assertRejects(
      () => roles(ctx, parse(["roles", "--pool", "P999"])),
      ArgumentError,
      "unknown pool",
    );
    await assertRejects(
      () => roles(ctx, parse(["roles", "--acma", "nope"])),
      ArgumentError,
      "invalid acma address",
    );
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});
