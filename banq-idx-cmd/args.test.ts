import { assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import { parse } from "./args.ts";

Deno.test("idx args: parses global flags and repeatable rpc", () => {
  const args = parse([
    "--testnet",
    "-r",
    "https://a.example",
    "--rpc=https://b.example",
    "--run",
    "v11b",
    "--json",
    "status",
  ]);
  assertEquals(args.command, "status");
  assertEquals(args.rest, []);
  assertEquals(args.testnet, true);
  assertEquals(args.rpc, ["https://a.example", "https://b.example"]);
  assertEquals(args.run, "v11b");
  assertEquals(args.json, true);
});

Deno.test("idx args: parses command options", () => {
  const args = parse([
    "holders",
    "APOW",
    "--mode=supply",
    "--pool=P000",
    "--wrapped",
    "--from-block=10",
    "--to-block",
    "20",
    "--limit",
    "5",
    "--type",
    "a,b",
    "--no-cache",
  ]);
  assertEquals(args.command, "holders");
  assertEquals(args.rest, ["APOW"]);
  assertEquals(args.mode, "supply");
  assertEquals(args.pool, "P000");
  assertEquals(args.wrapped, true);
  assertEquals(args.from_block, 10);
  assertEquals(args.to_block, 20);
  assertEquals(args.limit, 5);
  assertEquals(args.type, ["a", "b"]);
  assertEquals(args.no_cache, true);
});

Deno.test("idx args: rejects invalid mode and numeric options", () => {
  assertThrows(
    () => parse(["roles", "--mode=invalid"]),
    ArgumentError,
    "invalid mode",
  );
  assertThrows(
    () => parse(["holders", "--limit=0"]),
    ArgumentError,
    "invalid limit",
  );
  assertThrows(
    () => parse(["doctor", "--from-block=-1"]),
    ArgumentError,
    "invalid from-block",
  );
});
