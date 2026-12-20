import { assertEquals, assertRejects } from "@std/assert";
import { with_timeout } from "./with-timeout.ts";

Deno.test("with_timeout: resolves when the promise settles first", async () => {
  assertEquals(
    await with_timeout(Promise.resolve("ok"), 100),
    "ok",
  );
});

Deno.test("with_timeout: rejects with the caller error on timeout", async () => {
  const error = await assertRejects(
    () =>
      with_timeout(
        new Promise<never>(() => {}),
        1,
        () => new RangeError("timed out"),
      ),
    RangeError,
    "timed out",
  );
  assertEquals(error.name, "RangeError");
});

Deno.test("with_timeout: clears the timer after a fast resolution", async () => {
  const result = await with_timeout(Promise.resolve(42), 60_000);
  assertEquals(result, 42);
});
