import { assertEquals } from "@std/assert";
import {
  caps_override_addresses,
  contact_address_labels,
  pool_address_entries,
} from "./registry-env.ts";

const A = "0x0000000000000000000000000000000000000001";
const B = "0x0000000000000000000000000000000000000002";

Deno.test("registry env helpers: parse pool entries with run and scope", () => {
  const entries = {
    P000_ADDRESS_v11c: A,
    P001_ADDRESS_v11c: B,
    P000_ADDRESS_v11b: B,
    NOT_A_POOL: A,
  };
  assertEquals(pool_address_entries(entries, "v11c"), [
    { name: "P000", address: 1n },
    { name: "P001", address: 2n },
  ]);
  assertEquals(pool_address_entries(entries, "v11c", new Set(["P001"])), [
    { name: "P001", address: 2n },
  ]);
  assertEquals(pool_address_entries(entries, "v12a"), []);
});

Deno.test("registry env helpers: parse caps overrides and contacts", () => {
  const entries = {
    CAPS_ADDRESS_v11c: A,
    P000_CAPS_ADDRESS_v11c: B,
    P000_CAPS_ADDRESS_v11b: A,
    BOSS_ADDRESS: A,
    OTHER: B,
  };
  assertEquals(caps_override_addresses(entries, "v11c"), [2n]);
  assertEquals(contact_address_labels(entries), [
    [1n, "BOSS"],
  ]);
});
