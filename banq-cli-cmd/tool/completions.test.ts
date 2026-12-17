import { assertEquals } from "@std/assert";

Deno.test("completion options: private-key flag is not advertised", async () => {
  const source = await Deno.readTextFile(
    new URL("./completions.ts", import.meta.url),
  );
  assertEquals(source.includes("--private-key"), false);
  assertEquals(source.includes('"-k"'), false);
});
