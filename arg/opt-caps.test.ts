import { assertEquals } from "@std/assert";
import { opt_caps } from "./opt-caps.ts";

const OPTS = { permissions: { env: true } };

Deno.test("opt_caps [] returns address", OPTS, () => {
  const { address } = opt_caps();
  assertEquals(typeof address, "bigint");
});

Deno.test("opt_caps [P001] prefers pool-specific caps", OPTS, () => {
  const run = "v12a";
  const pool_key = "P001_CAPS_ADDRESS_v12a";
  const std_key = "CAPS_ADDRESS_v12a";
  const pool_addr = "0x2222222222222222222222222222222222222222";
  const std_addr = "0x1111111111111111111111111111111111111111";
  const prev_run = Deno.env.get("CONTRACT_RUN");
  const prev_pool = Deno.env.get(pool_key);
  const prev_std = Deno.env.get(std_key);
  Deno.env.set("CONTRACT_RUN", run);
  Deno.env.set(pool_key, pool_addr);
  Deno.env.set(std_key, std_addr);
  try {
    assertEquals(
      opt_caps("P001").address,
      0x2222222222222222222222222222222222222222n,
    );
    assertEquals(
      opt_caps().address,
      0x1111111111111111111111111111111111111111n,
    );
  } finally {
    if (prev_run !== undefined) Deno.env.set("CONTRACT_RUN", prev_run);
    else Deno.env.delete("CONTRACT_RUN");
    if (prev_pool !== undefined) Deno.env.set(pool_key, prev_pool);
    else Deno.env.delete(pool_key);
    if (prev_std !== undefined) Deno.env.set(std_key, prev_std);
    else Deno.env.delete(std_key);
  }
});

Deno.test("opt_caps [P002] prefers pool-specific caps", OPTS, () => {
  const run = "v11c";
  const pool_key = "P002_CAPS_ADDRESS_v11c";
  const std_key = "CAPS_ADDRESS_v11c";
  const pool_addr = "0x2222222222222222222222222222222222222222";
  const std_addr = "0x1111111111111111111111111111111111111111";
  const prev_run = Deno.env.get("CONTRACT_RUN");
  const prev_pool = Deno.env.get(pool_key);
  const prev_std = Deno.env.get(std_key);
  Deno.env.set("CONTRACT_RUN", run);
  Deno.env.set(pool_key, pool_addr);
  Deno.env.set(std_key, std_addr);
  try {
    assertEquals(
      opt_caps("P002").address,
      0x2222222222222222222222222222222222222222n,
    );
    assertEquals(
      opt_caps().address,
      0x1111111111111111111111111111111111111111n,
    );
  } finally {
    if (prev_run !== undefined) Deno.env.set("CONTRACT_RUN", prev_run);
    else Deno.env.delete("CONTRACT_RUN");
    if (prev_pool !== undefined) Deno.env.set(pool_key, prev_pool);
    else Deno.env.delete(pool_key);
    if (prev_std !== undefined) Deno.env.set(std_key, prev_std);
    else Deno.env.delete(std_key);
  }
});

Deno.test(
  "opt_caps honors args contract_run over CONTRACT_RUN env",
  OPTS,
  () => {
    const keys = [
      "CONTRACT_RUN",
      "P003_CAPS_ADDRESS_v11c",
      "CAPS_ADDRESS_v11c",
      "P003_CAPS_ADDRESS_v12a",
      "CAPS_ADDRESS_v12a",
    ];
    const prev = new Map(keys.map((key) => [key, Deno.env.get(key)]));
    Deno.env.set("CONTRACT_RUN", "v12a");
    Deno.env.set(
      "P003_CAPS_ADDRESS_v11c",
      "0x3333333333333333333333333333333333333333",
    );
    Deno.env.set(
      "CAPS_ADDRESS_v11c",
      "0x4444444444444444444444444444444444444444",
    );
    Deno.env.set(
      "P003_CAPS_ADDRESS_v12a",
      "0x5555555555555555555555555555555555555555",
    );
    Deno.env.set(
      "CAPS_ADDRESS_v12a",
      "0x6666666666666666666666666666666666666666",
    );
    try {
      assertEquals(
        opt_caps("P003", { contract_run: "v11c" }).address,
        0x3333333333333333333333333333333333333333n,
      );
      assertEquals(
        opt_caps(undefined, { contract_run: "v11c" }).address,
        0x4444444444444444444444444444444444444444n,
      );
      assertEquals(
        opt_caps("P003").address,
        0x5555555555555555555555555555555555555555n,
      );
      assertEquals(
        opt_caps().address,
        0x6666666666666666666666666666666666666666n,
      );
    } finally {
      for (const [key, value] of prev) {
        if (value !== undefined) Deno.env.set(key, value);
        else Deno.env.delete(key);
      }
    }
  },
);
