import { assert, assertEquals } from "@std/assert";
import {
  ADDRESS_RX,
  is_evm_address,
  is_oracle_name,
  is_pool_name,
  ORACLE_NAME_RX,
  POOL_NAME_RX,
} from "./validation.ts";

Deno.test("validation: shared address/pool/oracle patterns", () => {
  assert(ADDRESS_RX.test("0x0000000000000000000000000000000000000001"));
  assertEquals(is_evm_address("0x1234"), false);
  assertEquals(is_evm_address("0x" + "ab".repeat(20)), true);
  assert(POOL_NAME_RX.test("P000"));
  assertEquals(is_pool_name("p001"), true);
  assertEquals(is_pool_name("P00"), false);
  assert(ORACLE_NAME_RX.test("T000"));
  assertEquals(is_oracle_name("t001"), true);
  assertEquals(is_oracle_name("T00"), false);
});
