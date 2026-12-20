import { assertEquals } from "@std/assert";
import { iso } from "./iso.ts";

Deno.test("iso: converts unix seconds to an ISO timestamp", () => {
  assertEquals(iso(0), "1970-01-01T00:00:00.000Z");
  assertEquals(iso(1), "1970-01-01T00:00:01.000Z");
});
