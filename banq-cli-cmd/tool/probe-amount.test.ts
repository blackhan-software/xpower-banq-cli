import { assertEquals } from "@std/assert";
import { probeAmount } from "./probe-amount.ts";

/**
 * @group probeAmount
 */
Deno.test("probeAmount: default USDC -> 1 token", () => {
  assertEquals(probeAmount(6), 1_000_000n);
});
Deno.test("probeAmount: default APOW -> 1 token", () => {
  assertEquals(probeAmount(18n), 1_000_000_000_000_000_000n);
});
Deno.test("probeAmount: explicit human amount", () => {
  assertEquals(probeAmount(6, 1.5), 1_500_000n);
});
Deno.test("probeAmount: explicit zero", () => {
  assertEquals(probeAmount(18, 0), 0n);
});

Deno.test("probeAmount: exact string amount beyond 2^53", () => {
  assertEquals(probeAmount(0, "9007199254740993"), 9007199254740993n);
  assertEquals(
    probeAmount(6, "9007199254740993.123456"),
    9007199254740993123456n,
  );
});
Deno.test("probeAmount: exact decimal string", () => {
  assertEquals(
    probeAmount(18, "0.000000000000000001"),
    1n,
  );
});
