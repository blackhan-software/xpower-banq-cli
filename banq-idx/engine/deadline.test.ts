import { assertEquals, assertRejects } from "@std/assert";

import { IndexError } from "./error.ts";
import { with_deadline } from "./deadline.ts";

Deno.test("deadline: resolves before deadline", async () => {
  assertEquals(
    await with_deadline(Promise.resolve(42), Date.now() + 1_000, "late"),
    42,
  );
});

Deno.test("deadline: rejects an already-expired deadline", async () => {
  await assertRejects(
    () => with_deadline(Promise.resolve(1), Date.now() - 1, "expired"),
    IndexError,
    "expired",
  );
});

Deno.test("deadline: times out using IndexError", async () => {
  await assertRejects(
    () => with_deadline(new Promise(() => {}), Date.now() + 5, "timed out"),
    IndexError,
    "timed out",
  );
});
