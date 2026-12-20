import { assert, assertEquals } from "@std/assert";
import {
  ADDRESS_RX,
  HD_PATH_RX,
  is_evm_address,
  is_oracle_name,
  is_pool_name,
  is_zero_address,
  ORACLE_NAME_RX,
  POOL_NAME_RX,
  ZERO_ADDRESS_RX,
} from "./validation.ts";

Deno.test("validation: shared address/pool/oracle patterns", () => {
  assert(ADDRESS_RX.test("0x0000000000000000000000000000000000000001"));
  assertEquals(is_evm_address("0x1234"), false);
  assertEquals(is_evm_address("0x" + "ab".repeat(20)), true);
  assert(ZERO_ADDRESS_RX.test("0x" + "0".repeat(40)));
  assertEquals(is_zero_address("0x" + "0".repeat(40)), true);
  assertEquals(is_zero_address("0x" + "0".repeat(39) + "1"), false);
  assert(POOL_NAME_RX.test("P000"));
  assertEquals(is_pool_name("p001"), true);
  assertEquals(is_pool_name("P00"), false);
  assert(ORACLE_NAME_RX.test("T000"));
  assertEquals(is_oracle_name("t001"), true);
  assertEquals(is_oracle_name("T00"), false);
  assertEquals(HD_PATH_RX.test("m/44'/60'/0'/0/0"), true);
  assertEquals(HD_PATH_RX.test("m/44'/60'/0"), true);
  assertEquals(HD_PATH_RX.test("44'/60'"), false);
});
