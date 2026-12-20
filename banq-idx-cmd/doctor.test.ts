import { assertEquals } from "@std/assert";
import type { Config } from "../cfg/types.ts";
import {
  addr,
  CHAIN_ID,
  fixture_handlers,
  FixtureProvider,
  POOL,
  RUN,
} from "../test/mcp/fixture.ts";
import { parse } from "./args.ts";
import { idx_context } from "./context.ts";
import { doctor } from "./doctor.ts";

function config(): Config {
  return {
    provider: { urls: ["https://rpc.example"] },
    contract_run: RUN,
    contracts: {
      caps: {},
      pool_caps: {},
      pools: { P000: { [RUN]: addr(POOL) } },
    },
  };
}

Deno.test("idx doctor: all checks pass and probe is cleaned up", async () => {
  const root = Deno.makeTempDirSync();
  try {
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: config(),
      provider: new FixtureProvider(fixture_handlers()),
      cache_root: root,
    });
    const result = await doctor(ctx, parse(["doctor"]));
    const data = result.data as {
      ok: boolean;
      checks: { name: string; status: string }[];
    };
    assertEquals(data.ok, true);
    assertEquals(result.exit_code, 0);
    assertEquals(data.checks.every((check) => check.status === "ok"), true);
    assertEquals(
      [...Deno.readDirSync(root)].some((entry) =>
        entry.name.startsWith(".banq-idx-probe-")
      ),
      false,
    );
    assertEquals(result.text.includes("result: ok"), true);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx doctor: corrupt cache file fails with exit code 1", async () => {
  const root = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(`${root}/${CHAIN_ID}-0xbad.json`, "{oops");
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: config(),
      provider: new FixtureProvider(fixture_handlers()),
      cache_root: root,
    });
    const result = await doctor(ctx, parse(["doctor"]));
    const data = result.data as {
      ok: boolean;
      checks: { name: string; status: string }[];
    };
    assertEquals(data.ok, false);
    assertEquals(result.exit_code, 1);
    const integrity = data.checks.find((check) =>
      check.name === "cache_integrity"
    );
    assertEquals(integrity?.status, "fail");
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test("idx doctor: provider mismatch and failure fail checks", async () => {
  class FailProvider extends FixtureProvider {
    override getNetwork(): Promise<never> {
      return Promise.reject(new Error("rpc down"));
    }
  }
  const root = Deno.makeTempDirSync();
  try {
    const ctx = idx_context({
      network: "testnet",
      run: RUN,
      config: config(),
      provider: new FailProvider(fixture_handlers()),
      cache_root: root,
    });
    const result = await doctor(ctx, parse(["doctor"]));
    const data = result.data as {
      ok: boolean;
      checks: { name: string; status: string }[];
    };
    assertEquals(data.ok, false);
    assertEquals(result.exit_code, 1);
    const provider = data.checks.find((check) => check.name === "provider");
    assertEquals(provider?.status, "fail");
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});
