import { assert } from "@std/assert";
import { ANVIL_AVAILABLE } from "./anvil.ts";

const REQUIRED = ["1", "true", "yes", "on"].includes(
  (Deno.env.get("REQUIRE_ANVIL") ?? "").trim().toLowerCase(),
);

Deno.test(
  "anvil availability gate",
  { permissions: { env: true, run: true } },
  () => {
    if (REQUIRED) {
      assert(
        ANVIL_AVAILABLE,
        "REQUIRE_ANVIL is set but anvil is not installed on PATH",
      );
    }
  },
);
