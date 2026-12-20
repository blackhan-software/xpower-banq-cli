import { assertEquals, assertRejects } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { cli_next } from "../banq-cli/cli-router.ts";

const OPTS = {
  permissions: { env: true },
};

Deno.test("banq -p P000 -M supply [holders, APOW]", OPTS, async () => {
  const args = {
    pool: "P000",
    mode: "supply",
    rest: ["holders", "APOW"],
  };
  const call = [
    "holders",
    ["sAPOW", JSON.stringify({ page: 1, limit: 10, wrapped: false })],
    [false],
  ];
  const next = await cli_next(args as BanqArgs);
  assertEquals(next.value, call);
});

Deno.test(
  "banq -p P000 -M borrow [holders, XPOW, --wrapped]",
  OPTS,
  async () => {
    const args = {
      pool: "P000",
      mode: "borrow",
      wrapped: true,
      rest: ["holders", "XPOW"],
    };
    await assertRejects(
      () => cli_next(args as BanqArgs),
      ArgumentError,
      "--wrapped is only supported with --mode=supply",
    );
  },
);

Deno.test(
  "banq -p P000 -M supply [holders, APOW, --limit=20, --page=2]",
  OPTS,
  async () => {
    const args = {
      pool: "P000",
      mode: "supply",
      limit: 20,
      page: 2,
      wrapped: true,
      rest: ["holders", "APOW"],
    };
    const call = [
      "holders",
      ["sAPOW", JSON.stringify({ page: 2, limit: 20, wrapped: true })],
      [false],
    ];
    const next = await cli_next(args as BanqArgs);
    assertEquals(next.value, call);
  },
);

Deno.test(
  "banq -p P000 -M supply [holders] rejects missing token",
  OPTS,
  async () => {
    const args = { pool: "P000", mode: "supply", rest: ["holders"] };
    await assertRejects(
      () => cli_next(args as BanqArgs),
      ArgumentError,
      "insufficient arguments",
    );
  },
);

Deno.test(
  "banq -p P999 -M supply [holders, APOW] rejects invalid pool",
  OPTS,
  async () => {
    const args = { pool: "P999", mode: "supply", rest: ["holders", "APOW"] };
    await assertRejects(
      () => cli_next(args as BanqArgs),
      ArgumentError,
      "invalid pool: P999",
    );
  },
);

Deno.test(
  "banq -p P000 -M supply [holders, APOW] rejects bad paging",
  OPTS,
  async () => {
    const bad_limit = {
      pool: "P000",
      mode: "supply",
      limit: 101,
      rest: ["holders", "APOW"],
    };
    await assertRejects(
      () => cli_next(bad_limit as BanqArgs),
      ArgumentError,
      "invalid limit: 101",
    );
    const bad_page = {
      pool: "P000",
      mode: "supply",
      page: 0,
      rest: ["holders", "APOW"],
    };
    await assertRejects(
      () => cli_next(bad_page as BanqArgs),
      ArgumentError,
      "invalid page: 0",
    );
  },
);
