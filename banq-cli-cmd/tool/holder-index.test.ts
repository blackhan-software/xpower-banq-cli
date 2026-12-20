import { assertEquals, assertRejects } from "@std/assert";

import {
  addr,
  CHAIN_ID,
  fixture_handlers,
  S_POS_A,
  WAD,
} from "../../test/mcp/fixture.ts";
import {
  HolderTestProvider,
  transfer_log,
} from "../../test/mcp/holder-provider.ts";
import { run_holder_index } from "./holder-index.ts";

Deno.test("cli holder index: waits for a ready snapshot", async () => {
  const provider = new HolderTestProvider(fixture_handlers(), 100, 10);
  provider.logs = [
    transfer_log({
      address: addr(S_POS_A),
      to: addr(0x5001n),
      value: 1_000n * WAD,
      block: 20,
    }),
  ];
  const snapshot = await run_holder_index({
    provider,
    chain_id: CHAIN_ID,
    address: addr(S_POS_A),
    timeout_ms: 2_000,
    poll_ms: 5,
  });
  assertEquals(snapshot.status, "ready");
  assertEquals(snapshot.holders?.length, 1);
});

Deno.test("cli holder index: surfaces errors and stops timers", async () => {
  const provider = new HolderTestProvider(fixture_handlers(), 100, 10);
  provider.fail_logs = true;
  await assertRejects(
    () =>
      run_holder_index({
        provider,
        chain_id: CHAIN_ID,
        address: addr(S_POS_A),
        timeout_ms: 2_000,
        poll_ms: 5,
      }),
    Error,
    "logs failed",
  );
});
