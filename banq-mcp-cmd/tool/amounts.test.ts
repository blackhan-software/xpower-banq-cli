import { assertEquals } from "@std/assert";
import { U112_MAX } from "../../contract/read/contracts.ts";
import {
  amount_of,
  cap_of,
  cap_of_parts,
  headroom_of,
  hex,
  iso_of,
  sanitize,
  wad_of,
} from "./amounts.ts";

Deno.test("mcp amounts: hex and amount formatting", () => {
  assertEquals(hex(1n), "0x0000000000000000000000000000000000000001");
  assertEquals(amount_of(1_500_000n, 6), {
    raw: "1500000",
    value: "1.5",
  });
  assertEquals(wad_of(10n ** 18n), {
    raw: "1000000000000000000",
    value: "1.0",
  });
});

Deno.test("mcp amounts: caps, unlimited sentinel and headroom", () => {
  const unlimited = cap_of_parts(U112_MAX, 12, 18);
  assertEquals(unlimited.unlimited, true);
  assertEquals(unlimited.value, null);
  assertEquals(headroom_of(unlimited, 100n, 18), {
    raw: null,
    value: null,
    reason: "unlimited",
  });
  const limited = cap_of_parts(1000n, 5, 2);
  assertEquals(limited.value, "10.0");
  assertEquals(headroom_of(limited, 400n, 2), {
    raw: "600",
    value: "6.0",
    reason: null,
  });
  assertEquals(headroom_of(limited, 2000n, 2).raw, "0");
  assertEquals(cap_of([100n, 3n] as never, 18).raw, "100");
});

Deno.test("mcp amounts: timestamps and sanitization", () => {
  assertEquals(iso_of(0), null);
  assertEquals(iso_of(-1), null);
  assertEquals(iso_of(0n), null);
  assertEquals(iso_of(1), "1970-01-01T00:00:01.000Z");
  assertEquals(sanitize("  abc\u0000def  ", 4), "abcd");
  assertEquals(sanitize(123, 10), "123");
});
