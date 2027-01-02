import { assertEquals, assertThrows } from "@std/assert";

import { ArgumentError } from "../arg/types.ts";
import {
  load_config,
  merge_config,
  validate_config,
  validate_overlay,
} from "./load.ts";

const ADDRESS = "0x1000000000000000000000000000000000000001";

function config(contracts: unknown[] = []) {
  return validate_config({
    provider: { urls: ["https://example.invalid/rpc"] },
    contracts: { pools: {}, caps: {} },
    events: { contracts },
  });
}

Deno.test("config: event contracts accept retained deployments", () => {
  const parsed = config([{
    address: ADDRESS,
    run: "v12a",
    family: "pool",
    pool: "P007",
  }]);
  assertEquals(parsed.events?.contracts.length, 1);
  assertEquals(parsed.events?.contracts[0].pool, "P007");
});

Deno.test("config: event contracts reject bad families and unquoted addresses", () => {
  assertThrows(
    () => config([{ address: ADDRESS, run: "v12a", family: "other" }]),
    ArgumentError,
    "family",
  );
  assertThrows(
    () => config([{ address: 123, run: "v12a", family: "pool" }]),
    ArgumentError,
    "address",
  );
});

Deno.test("config: overlay event contracts append to the base list", () => {
  const base = config([{
    address: ADDRESS,
    run: "v12a",
    family: "pool",
    pool: "P000",
  }]);
  const over = validate_overlay({
    events: {
      contracts: [{
        address: "0x1000000000000000000000000000000000000002",
        run: "v11c",
        family: "vault",
      }],
    },
  });
  const merged = merge_config(base, over);
  assertEquals(merged.events?.contracts.length, 2);
});

Deno.test("config: event budget settings validate and merge", () => {
  const base = validate_config({
    provider: { urls: ["https://example.invalid/rpc"] },
    contracts: { pools: {}, caps: {} },
    events: {
      contracts: [],
      window_days: 7,
      max_blocks: 50000,
      deadline_ms: 9000,
      request_timeout_ms: 4000,
      chunk_blocks: 1000,
      chunk_blocks_max: 5000,
    },
  });
  assertEquals(base.events?.window_days, 7);
  assertEquals(base.events?.max_blocks, 50000);
  assertEquals(base.events?.deadline_ms, 9000);
  assertEquals(base.events?.request_timeout_ms, 4000);
  assertEquals(base.events?.chunk_blocks, 1000);
  assertEquals(base.events?.chunk_blocks_max, 5000);

  const over = validate_overlay({
    events: { max_blocks: 25000, chunk_blocks: 500 },
  });
  const merged = merge_config(base, over);
  assertEquals(merged.events?.window_days, 7);
  assertEquals(merged.events?.max_blocks, 25000);
  assertEquals(merged.events?.chunk_blocks, 500);
  assertEquals(merged.events?.chunk_blocks_max, 5000);

  assertThrows(
    () =>
      validate_config({
        provider: { urls: ["https://example.invalid/rpc"] },
        contracts: { pools: {}, caps: {} },
        events: { contracts: [], max_blocks: 0 },
      }),
    ArgumentError,
    "positive integer",
  );
  assertThrows(
    () =>
      validate_config({
        provider: { urls: ["https://example.invalid/rpc"] },
        contracts: { pools: {}, caps: {} },
        events: { contracts: [], window_days: -1 },
      }),
    ArgumentError,
    "positive number",
  );
});

Deno.test("config: overlay without provider inherits base provider urls", () => {
  const base = config();
  const over = validate_overlay({ contract_run: "v11c" });
  const merged = merge_config(base, over);
  assertEquals(merged.provider.urls, ["https://example.invalid/rpc"]);
});

Deno.test("config: overlay with provider replaces base provider urls", () => {
  const base = config();
  const over = validate_overlay({
    provider: { urls: ["https://local.invalid/rpc"] },
  });
  const merged = merge_config(base, over);
  assertEquals(merged.provider.urls, ["https://local.invalid/rpc"]);
});

Deno.test("config: local overlay without provider retains base provider", () => {
  const dir = Deno.makeTempDirSync();
  try {
    Deno.mkdirSync(`${dir}/yml`, { recursive: true });
    Deno.writeTextFileSync(
      `${dir}/yml/banq.testnet.yaml`,
      [
        "provider:",
        '  urls: ["https://base.invalid/rpc"]',
        "contracts:",
        "  caps: {}",
        "  pools: {}",
        "",
      ].join("\n"),
    );
    Deno.writeTextFileSync(
      `${dir}/yml/banq.testnet.local.yaml`,
      [
        "contract_run: v11c",
        "",
      ].join("\n"),
    );
    const loaded = load_config("testnet", { base_dir: dir, local: true });
    assertEquals(loaded.provider.urls, ["https://base.invalid/rpc"]);
    assertEquals(loaded.contract_run, "v11c");
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});
