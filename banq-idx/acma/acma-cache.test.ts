import { assertEquals } from "@std/assert";
import {
  acma_cache_dir,
  events_from_cache,
  list_acma_cache,
  load_cache,
  save_cache,
} from "./acma-cache.ts";
import type { AcmaCacheData } from "./acma-types.ts";

/**
 * @group positive tests — events_from_cache roundtrip
 */
Deno.test("acma-cache: events_from_cache parses bigints", () => {
  const data: AcmaCacheData = {
    chainId: 43114,
    acma: "0x1234",
    fromBlock: 100,
    toBlock: 200,
    events: [{
      block: 150,
      logIndex: 0,
      txHash: "0xabc",
      kind: "granted",
      roleId: "123",
      account: "456",
      delay: 0,
      since: 0,
      newMember: true,
    }],
  };
  const events = events_from_cache(data);
  assertEquals(events.length, 1);
  assertEquals(events[0].roleId, 123n);
  assertEquals(events[0].account, 456n);
  assertEquals(events[0].block, 150);
  assertEquals(events[0].kind, "granted");
});

/**
 * @group positive tests — events_from_cache empty
 */
Deno.test("acma-cache: events_from_cache empty", () => {
  const data: AcmaCacheData = {
    chainId: 43114,
    acma: "0x1234",
    fromBlock: 0,
    toBlock: 0,
    events: [],
  };
  const events = events_from_cache(data);
  assertEquals(events.length, 0);
});

/**
 * @group positive tests — events_from_cache all event kinds
 */
Deno.test("acma-cache: events_from_cache labeled event", () => {
  const data: AcmaCacheData = {
    chainId: 1,
    acma: "0x0",
    fromBlock: 0,
    toBlock: 100,
    events: [{
      block: 50,
      logIndex: 0,
      txHash: "0xdef",
      kind: "labeled",
      roleId: "99",
      label: "MY_ROLE",
    }],
  };
  const events = events_from_cache(data);
  assertEquals(events[0].kind, "labeled");
  assertEquals(events[0].roleId, 99n);
  assertEquals(events[0].label, "MY_ROLE");
});

/**
 * @group positive tests — events_from_cache target events
 */
Deno.test("acma-cache: events_from_cache fn-role event", () => {
  const data: AcmaCacheData = {
    chainId: 1,
    acma: "0x0",
    fromBlock: 0,
    toBlock: 100,
    events: [{
      block: 50,
      logIndex: 0,
      txHash: "0x123",
      kind: "fn-role",
      target: "4660",
      selector: "0xaabbccdd",
      roleId: "5",
    }],
  };
  const events = events_from_cache(data);
  assertEquals(events[0].target, 4660n);
  assertEquals(events[0].selector, "0xaabbccdd");
  assertEquals(events[0].roleId, 5n);
});

/**
 * @group positive tests — events_from_cache operation events
 */
Deno.test("acma-cache: events_from_cache op·sched event", () => {
  const data: AcmaCacheData = {
    chainId: 1,
    acma: "0x0",
    fromBlock: 0,
    toBlock: 100,
    events: [{
      block: 50,
      logIndex: 0,
      txHash: "0x456",
      kind: "op·sched",
      operationId: "0xabcdef",
      nonce: 1,
      schedule: 1700000000,
      caller: "100",
      target: "200",
      data: "0x",
    }],
  };
  const events = events_from_cache(data);
  assertEquals(events[0].kind, "op·sched");
  assertEquals(events[0].caller, 100n);
  assertEquals(events[0].target, 200n);
  assertEquals(events[0].nonce, 1);
});

Deno.test("acma-cache: list_acma_cache reports valid files and chain filter", () => {
  const dir = Deno.makeTempDirSync();
  try {
    save_cache(
      43113,
      "0x1111111111111111111111111111111111111111",
      10,
      20,
      [],
      dir,
    );
    save_cache(
      43114,
      "0x2222222222222222222222222222222222222222",
      30,
      40,
      [],
      dir,
    );
    const all = list_acma_cache(dir);
    assertEquals(all.length, 2);
    assertEquals(all.every((entry) => entry.valid), true);
    assertEquals(all.map((entry) => entry.chain_id), [43113, 43114]);
    const testnet = list_acma_cache(dir, 43113);
    assertEquals(testnet.length, 1);
    assertEquals(testnet[0].acma, "0x1111111111111111111111111111111111111111");
    assertEquals(testnet[0].events, 0);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("acma-cache: list_acma_cache surfaces corrupt files", () => {
  const dir = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(`${dir}/43113-0xbad.json`, "{not json");
    const [entry] = list_acma_cache(dir);
    assertEquals(entry.valid, false);
    assertEquals(entry.error?.includes("not valid JSON"), true);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("acma-cache: load_cache rejects reversed range and invalid event shape", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const acma = "0x1111111111111111111111111111111111111111";
    for (
      const data of [
        { chainId: 43113, acma, fromBlock: 20, toBlock: 10, events: [] },
        {
          chainId: 43113,
          acma,
          fromBlock: 10,
          toBlock: 20,
          events: [{ block: 15, logIndex: 0, txHash: "0x1", kind: "bad" }],
        },
        {
          chainId: 43113,
          acma,
          fromBlock: 10,
          toBlock: 20,
          events: [{ block: 15, logIndex: 0, txHash: "0x1" }],
        },
      ]
    ) {
      Deno.writeTextFileSync(
        `${dir}/43113-${acma}.json`,
        JSON.stringify(data),
      );
      assertEquals(load_cache(43113, acma, dir), null);
    }
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("acma-cache: acma_cache_dir honors env precedence", () => {
  const env_of = (values: Record<string, string>) => ({
    get: (key: string) => values[key],
  });
  assertEquals(
    acma_cache_dir(env_of({
      XDG_CACHE_HOME: "/xdg",
      LOCALAPPDATA: "/local",
      HOME: "/home",
    })),
    "/xdg/banq-cli/acma",
  );
  assertEquals(
    acma_cache_dir(env_of({
      LOCALAPPDATA: "/local",
      HOME: "/home",
    })),
    "/local/banq-cli/acma",
  );
  assertEquals(
    acma_cache_dir(env_of({ HOME: "/home" })),
    "/home/.cache/banq-cli/acma",
  );
  assertEquals(
    acma_cache_dir(env_of({})),
    "./.cache/banq-cli/acma",
  );
});

Deno.test("acma-cache: save_cache roundtrips, overwrites and leaves no temp files", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const acma = "0x1111111111111111111111111111111111111111";
    save_cache(43113, acma, 10, 20, [{
      block: 15,
      logIndex: 0,
      txHash: "0xabc",
      kind: "labeled",
      roleId: 99n,
      label: "ROLE_99",
    }], dir);
    const first = load_cache(43113, acma, dir);
    assertEquals(first?.fromBlock, 10);
    assertEquals(first?.toBlock, 20);
    assertEquals(first?.chainId, 43113);
    assertEquals(first?.acma, acma);
    assertEquals(first?.events.length, 1);
    const first_events = events_from_cache(first!);
    assertEquals(first_events[0].kind, "labeled");
    assertEquals(first_events[0].roleId, 99n);
    assertEquals(first_events[0].label, "ROLE_99");

    save_cache(43113, acma, 10, 30, [{
      block: 25,
      logIndex: 0,
      txHash: "0xdef",
      kind: "labeled",
      roleId: 100n,
      label: "ROLE_100",
    }], dir);
    const second = load_cache(43113, acma, dir);
    assertEquals(second?.fromBlock, 10);
    assertEquals(second?.toBlock, 30);
    assertEquals(second?.events.length, 1);
    const files = [...Deno.readDirSync(dir)].map((entry) => entry.name);
    assertEquals(files, [`43113-${acma}.json`]);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("acma-cache: load_cache rejects missing, corrupt and mismatched files", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const acma = "0x1111111111111111111111111111111111111111";
    const other = "0x2222222222222222222222222222222222222222";
    assertEquals(load_cache(43113, acma, dir), null);

    save_cache(43113, acma, 10, 20, [], dir);
    assertEquals(load_cache(43114, acma, dir), null);
    assertEquals(load_cache(43113, other, dir), null);

    Deno.writeTextFileSync(`${dir}/43113-${other}.json`, "{not json");
    assertEquals(load_cache(43113, other, dir), null);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});
