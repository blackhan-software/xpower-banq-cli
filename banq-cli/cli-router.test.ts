import { assertEquals, assertRejects } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import type { BanqArgs } from "./cli-args.ts";
import { cli_next, command_tokens, find_command } from "./cli-router.ts";
import { COMMAND_SPECS } from "./cli-command-specs.ts";
import { HELP_TOPICS } from "./cli-help.ts";

Deno.test("banq []", async () => {
  const args = { rest: [] as string[] } as BanqArgs;
  const next = await cli_next(args);
  assertEquals(next.value, undefined);
});
Deno.test("banq [xyz]", () => {
  const args = { rest: ["xyz"] } as BanqArgs;
  assertRejects(
    () => cli_next(args),
    ArgumentError,
    "unknown command: xyz",
  );
});

Deno.test("command registry: aliases are unique and resolve", () => {
  const seen = new Set<string>();
  for (const spec of COMMAND_SPECS) {
    for (const token of [spec.name, ...spec.aliases]) {
      assertEquals(seen.has(token), false, `duplicate token: ${token}`);
      seen.add(token);
      assertEquals(find_command(token)?.name, spec.name);
    }
  }
});

Deno.test("command listing: includes public commands and hides pass", () => {
  const tokens = command_tokens();
  for (
    const expected of [
      "track-position",
      "tp",
      "cap-limit",
      "cap",
      "cl",
      "supply",
      "su",
    ]
  ) {
    assertEquals(tokens.includes(expected), true, `missing ${expected}`);
  }
  assertEquals(tokens.includes("pass"), false);
  assertEquals(tokens.includes("pa"), false);
  assertEquals(find_command("tp")?.hidden ?? false, false);
  assertEquals(find_command("pass")?.hidden, true);
});

Deno.test("command help: every public command has a help page", () => {
  for (const spec of COMMAND_SPECS) {
    if (spec.hidden) continue;
    assertEquals(
      HELP_TOPICS.includes(spec.name),
      true,
      `missing help for ${spec.name}`,
    );
  }
});
