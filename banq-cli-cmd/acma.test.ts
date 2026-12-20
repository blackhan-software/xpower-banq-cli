import { assertEquals, assertRejects } from "@std/assert";
import { ethers } from "ethers";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { cli_next } from "../banq-cli/cli-router.ts";
import { ArgumentError } from "../arg/types.ts";
import { load_cache, save_cache } from "../banq-idx/acma/acma-cache.ts";
import { acma_abi } from "../contract/abi/abis.ts";
import { ACMA, addr, CHAIN_ID, RUN } from "../test/mcp/fixture.ts";
import { event_log, EventTestProvider } from "../test/mcp/event-provider.ts";
import { scan_events } from "./acma.ts";

const OPTS = {
  permissions: { env: true },
};
/**
 * @group positive tests — dry-run default (show)
 */
Deno.test("banq [acma, pool=P000]", OPTS, async () => {
  const args = { pool: "P000", rest: ["acma"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["show"], [false]]);
});
/**
 * @group positive tests — dry-run show
 */
Deno.test("banq [acma, show, pool=P000]", OPTS, async () => {
  const args = { pool: "P000", rest: ["acma", "show"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["show"], [false]]);
});
/**
 * @group positive tests — dry-run roles
 */
Deno.test("banq [acma, roles, pool=P000]", OPTS, async () => {
  const args = { pool: "P000", rest: ["acma", "roles"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["roles"], [false]]);
});
/**
 * @group positive tests — dry-run members
 */
Deno.test("banq [acma, members, pool=P000]", OPTS, async () => {
  const args = { pool: "P000", rest: ["acma", "members"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["members"], [false]]);
});
/**
 * @group positive tests — dry-run targets
 */
Deno.test("banq [acma, targets, pool=P000]", OPTS, async () => {
  const args = { pool: "P000", rest: ["acma", "targets"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["targets"], [false]]);
});
/**
 * @group positive tests — dry-run hierarchy
 */
Deno.test("banq [acma, hierarchy, pool=P000]", OPTS, async () => {
  const args = { pool: "P000", rest: ["acma", "hierarchy"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["hierarchy"], [false]]);
});
/**
 * @group positive tests — dry-run delays
 */
Deno.test("banq [acma, delays, pool=P000]", OPTS, async () => {
  const args = { pool: "P000", rest: ["acma", "delays"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["delays"], [false]]);
});
/**
 * @group positive tests — dry-run logs
 */
Deno.test("banq [acma, logs, pool=P000]", OPTS, async () => {
  const args = { pool: "P000", rest: ["acma", "logs"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["logs"], [false]]);
});
/**
 * @group positive tests — dry-run json flag
 */
Deno.test("banq --json [acma, pool=P000]", OPTS, async () => {
  const args = { json: true, pool: "P000", rest: ["acma"] };
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, ["acma", ["show"], [false]]);
});
/**
 * @group negative tests — requires --pool or --acma
 */
Deno.test("banq [acma] requires --pool or --acma", OPTS, async () => {
  const args = { rest: ["acma"] };
  await assertRejects(
    () => cli_next(args as BanqArgs),
    ArgumentError,
    "acma: --pool is required",
  );
});

function label_provider(
  block: number,
  label: string,
): EventTestProvider {
  const provider = new EventTestProvider();
  provider.logs = [
    event_log({
      address: addr(ACMA),
      interface: new ethers.Interface(acma_abi(RUN)),
      event: "RoleLabel",
      args: [10n, label],
      block,
      block_hash: provider.block_hash(block),
    }),
  ];
  return provider;
}

Deno.test("banq acma scan: cache hit avoids RPC", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const acma = addr(ACMA);
    save_cache(CHAIN_ID, acma, 0, 100, [{
      block: 50,
      logIndex: 0,
      txHash: `0x${"aa".repeat(32)}`,
      kind: "labeled",
      roleId: 10n,
      label: "CACHED_ROLE",
    }], root);
    const provider = label_provider(120, "RPC_ROLE");
    const events = await scan_events({
      provider: provider as unknown as ethers.Provider,
      acma_hex: acma,
      chain_id: CHAIN_ID,
      to_block: 100,
      max_blocks: 50,
      no_cache: false,
      from_block_arg: 0,
      on_block: undefined,
      run: RUN,
      cache_root: root,
    });
    assertEquals(events.map((event) => event.block), [50]);
    assertEquals(provider.get_log_calls, 0);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("banq acma scan: reads cache, fetches gap via RPC and updates cache", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const acma = addr(ACMA);
    save_cache(CHAIN_ID, acma, 0, 100, [{
      block: 50,
      logIndex: 0,
      txHash: `0x${"aa".repeat(32)}`,
      kind: "labeled",
      roleId: 10n,
      label: "CACHED_ROLE",
    }], root);
    const provider = label_provider(120, "RPC_ROLE");
    const events = await scan_events({
      provider: provider as unknown as ethers.Provider,
      acma_hex: acma,
      chain_id: CHAIN_ID,
      to_block: 150,
      max_blocks: 50,
      no_cache: false,
      from_block_arg: undefined,
      on_block: undefined,
      run: RUN,
      cache_root: root,
    });
    assertEquals(events.map((event) => event.block), [50, 120]);
    assertEquals(
      events.map((event) => event.kind === "labeled" ? event.label : null),
      ["CACHED_ROLE", "RPC_ROLE"],
    );
    assertEquals(provider.log_ranges, [{ from: 101, to: 150 }]);
    const cached = load_cache(CHAIN_ID, acma, root);
    assertEquals(cached?.fromBlock, 0);
    assertEquals(cached?.toBlock, 150);
    assertEquals(cached?.events.map((event) => event.block), [50, 120]);
    assertEquals(
      [...Deno.readDirSync(root)].map((entry) => entry.name),
      [`${CHAIN_ID}-${acma}.json`],
    );
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("banq acma scan: missing cache scans via RPC and creates cache", async () => {
  const base = Deno.makeTempDirSync();
  const root = `${base}/acma`;
  try {
    const provider = label_provider(120, "RPC_ROLE");
    const events = await scan_events({
      provider: provider as unknown as ethers.Provider,
      acma_hex: addr(ACMA),
      chain_id: CHAIN_ID,
      to_block: 150,
      max_blocks: 50,
      no_cache: false,
      from_block_arg: 100,
      on_block: undefined,
      run: RUN,
      cache_root: root,
    });
    assertEquals(events.map((event) => event.block), [120]);
    const cached = load_cache(CHAIN_ID, addr(ACMA), root);
    assertEquals(cached?.fromBlock, 100);
    assertEquals(cached?.toBlock, 150);
    assertEquals(cached?.events.map((event) => event.block), [120]);
    assertEquals([...Deno.readDirSync(base)].map((entry) => entry.name), [
      "acma",
    ]);
  } finally {
    Deno.removeSync(base, { recursive: true });
  }
});

Deno.test("banq acma scan: cache write failure does not abort scan", async () => {
  const base = Deno.makeTempDirSync();
  const root = `${base}/not-a-directory`;
  try {
    Deno.writeTextFileSync(root, "file");
    const provider = label_provider(120, "RPC_ROLE");
    const events = await scan_events({
      provider: provider as unknown as ethers.Provider,
      acma_hex: addr(ACMA),
      chain_id: CHAIN_ID,
      to_block: 150,
      max_blocks: 50,
      no_cache: false,
      from_block_arg: 100,
      on_block: undefined,
      run: RUN,
      cache_root: root,
    });
    assertEquals(events.map((event) => event.block), [120]);
    assertEquals(Deno.readTextFileSync(root), "file");
  } finally {
    Deno.removeSync(base, { recursive: true });
  }
});
