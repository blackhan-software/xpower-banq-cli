import { assertEquals, assertThrows } from "@std/assert";
import { opt_contract_run } from "./opt-contract-run.ts";
import { ArgumentError } from "./types.ts";

const OPTS = { permissions: { env: true } };

Deno.test("opt_contract_run [v12a] case-insensitive", OPTS, () => {
  assertEquals(
    opt_contract_run({ contract_run: "V12A" as "v12a" }),
    { contract_run: "v12a" },
  );
});
Deno.test("opt_contract_run [v11b]", OPTS, () => {
  assertEquals(opt_contract_run({ contract_run: "v11b" }), {
    contract_run: "v11b",
  });
});
Deno.test("opt_contract_run [v11c]", OPTS, () => {
  assertEquals(opt_contract_run({ contract_run: "v11c" }), {
    contract_run: "v11c",
  });
});
Deno.test("opt_contract_run [invalid] throws", OPTS, () => {
  assertThrows(
    () => opt_contract_run({ contract_run: "v99z" as "v11b" }),
    ArgumentError,
  );
});
Deno.test("opt_contract_run [] env fallback", OPTS, () => {
  // CONTRACT_RUN is set via --env flags in test
  const result = opt_contract_run();
  assertEquals(result.contract_run, "v12a");
});
