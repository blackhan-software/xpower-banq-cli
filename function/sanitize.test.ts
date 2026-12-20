import { assertEquals } from "@std/assert";
import { sanitize } from "./sanitize.ts";

Deno.test("sanitize: strips control characters and bounds length", () => {
  assertEquals(sanitize("  abc\u0000def  ", 4), "abcd");
  assertEquals(sanitize(123, 10), "123");
  assertEquals(sanitize("abcdef", 3), "abc");
});
