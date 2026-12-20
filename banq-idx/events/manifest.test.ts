import { assertEquals } from "@std/assert";
import type { Config } from "../../cfg/types.ts";
import { event_contracts_from_config } from "./manifest.ts";

Deno.test("events manifest: includes configured pools and retained contracts", () => {
  const config = {
    provider: { urls: ["https://rpc.example"] },
    contracts: {
      caps: {},
      pool_caps: {},
      pools: {
        P000: { v11c: "0x0000000000000000000000000000000000000001" },
      },
    },
    contacts: {},
    events: {
      contracts: [{
        address: "0x0000000000000000000000000000000000000002",
        run: "v11b",
        family: "pool",
        pool: "P001",
      }],
    },
  } as unknown as Config;
  assertEquals(event_contracts_from_config(config), [
    {
      address: "0x0000000000000000000000000000000000000001",
      run: "v11c",
      family: "pool",
      pool: "P000",
    },
    {
      address: "0x0000000000000000000000000000000000000002",
      run: "v11b",
      family: "pool",
      pool: "P001",
    },
  ]);
});
