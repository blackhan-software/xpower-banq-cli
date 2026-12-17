import { assertEquals } from "@std/assert";
import pkg from "../package.json" with { type: "json" };
import denoConfig from "../deno.json" with { type: "json" };

Deno.test("version metadata: package.json and deno.json agree", () => {
  assertEquals(denoConfig.version, pkg.version);
});
