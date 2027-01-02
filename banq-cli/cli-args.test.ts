import { assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import { parse } from "./cli-args.ts";

Deno.test("parse []", () => {
  const args = parse([]);
  assertEquals(args.rest, []);
});
Deno.test("parse [--version]", () => {
  const args = parse(["--version"]);
  assertEquals(args.version, true);
  assertEquals(args.v, true);
  assertEquals(args.rest, []);
});
Deno.test("parse [-v]", () => {
  const args = parse(["-v"]);
  assertEquals(args.version, true);
  assertEquals(args.v, true);
  assertEquals(args.rest, []);
});
Deno.test("parse [--contract-run=v11b]", () => {
  const args = parse(["--contract-run=v11b"]);
  assertEquals(args.contract_run, "v11b");
  assertEquals(args.V, "v11b");
  assertEquals(args.rest, []);
});
Deno.test("parse [-V v11b]", () => {
  const args = parse(["-V", "v11b"]);
  assertEquals(args.contract_run, "v11b");
  assertEquals(args.V, "v11b");
  assertEquals(args.rest, []);
});
Deno.test("parse [--mainnet]", () => {
  const args = parse(["--mainnet"]);
  assertEquals(args.mainnet, true);
  assertEquals(args.testnet, false);
  assertEquals(args.rest, []);
});
Deno.test("parse [--testnet]", () => {
  const args = parse(["--testnet"]);
  assertEquals(args.testnet, true);
  assertEquals(args.rest, []);
});
Deno.test("parse [--network=testnet]", () => {
  const args = parse(["--network=testnet"]);
  assertEquals(args.network, "testnet");
  assertEquals(args.rest, []);
});
Deno.test("parse [--help]", () => {
  const args = parse(["--help"]);
  assertEquals(args.help, true);
  assertEquals(args.h, true);
  assertEquals(args.rest, []);
});
Deno.test("parse [-h]", () => {
  const args = parse(["-h"]);
  assertEquals(args.help, true);
  assertEquals(args.h, true);
  assertEquals(args.rest, []);
});
Deno.test("parse [--pool={none,P000}]", () => {
  const defs = parse([]);
  assertEquals(defs.pool, undefined);
  assertEquals(defs.rest, []);
  const args = parse(["--pool=P000"]);
  assertEquals(args.pool, "P000");
  assertEquals(args.rest, []);
});
Deno.test("parse [--oracle={none,T000}]", () => {
  const defs = parse([]);
  assertEquals(defs.oracle, undefined);
  assertEquals(defs.rest, []);
  const args = parse(["--oracle=T000"]);
  assertEquals(args.oracle, "T000");
  assertEquals(args.rest, []);
});
Deno.test("parse [--provider-url={none,file:///socket}]", () => {
  const defs = parse([]);
  assertEquals(defs.provider_url, undefined);
  assertEquals(defs.rest, []);
  const args = parse(["--provider-url=file:///socket"]);
  assertEquals(args.provider_url, "file:///socket");
  assertEquals(args.rest, []);
});
Deno.test("parse [--hd-path={none,44'/60'/0'/0/1}]", () => {
  const defs = parse([]);
  assertEquals(defs.hd_path, undefined);
  assertEquals(defs.rest, []);
  const args = parse(["--hd-path=44'/60'/0'/0/1"]);
  assertEquals(args.hd_path, "44'/60'/0'/0/1");
  assertEquals(args.rest, []);
});
Deno.test("parse [--batch-size={none,8}]", () => {
  const defs = parse([]);
  assertEquals(defs.batch_size, undefined);
  assertEquals(defs.rest, []);
  const args = parse(["--batch-size=8"]);
  assertEquals(args.batch_size, 8);
  assertEquals(args.b, 8);
  assertEquals(args.rest, []);
});
Deno.test("parse [-b 8]", () => {
  const args = parse(["-b", "8"]);
  assertEquals(args.batch_size, "8");
  assertEquals(args.rest, []);
});

Deno.test("parse [space-separated hex option values are preserved]", () => {
  const addr = "0x" + "ab".repeat(20);
  assertEquals(parse(["--to", addr]).to, addr);
  assertEquals(parse(["--acma", addr]).acma, addr);
  assertEquals(parse(["--gas-limit", "0x10"]).gas_limit, "0x10");
  assertEquals(parse([addr]).rest, [BigInt(addr)]);
  assertEquals(parse(["100"]).rest, [100]);
});

Deno.test("parse [positionals preserve precision-sensitive text]", () => {
  const decimal = "1.123456789012345678";
  const huge = "9007199254740993";
  const max_safe = "9007199254740991";
  const addr = "0x" + "ab".repeat(20);
  assertEquals(
    parse(["supply", decimal, huge, max_safe, "100", addr]).rest,
    ["supply", decimal, huge, Number(max_safe), 100, BigInt(addr)],
  );
});

Deno.test("parse [hex pool and address options are preserved]", () => {
  const addr = "0x" + "ab".repeat(20);
  assertEquals(parse(["--pool", addr]).pool, addr);
  assertEquals(parse(["--pool=" + addr]).pool, addr);
  assertEquals(parse(["--address", addr]).address, addr);
  assertEquals(parse(["--address=" + addr]).address, addr);
  assertEquals(parse(["-p", addr]).p, addr);
});

Deno.test("parse [removed private-key options are rejected]", () => {
  const key = "0x" + "11".repeat(32);
  for (
    const args of [
      ["--private-key", key],
      [`--private-key=${key}`],
      ["--private_key", key],
      [`--private_key=${key}`],
      ["-k", key],
      [`-k${key}`],
    ]
  ) {
    const err = assertThrows(() => parse(args), ArgumentError);
    assertEquals(err.message.startsWith("unknown option:"), true);
    assertEquals(err.message.includes(key), false);
    assertEquals(err.message.includes("11".repeat(32)), false);
  }
});

Deno.test("parse [unknown options are rejected]", () => {
  assertThrows(
    () => parse(["--not-an-option", "1"]),
    ArgumentError,
    "unknown option: --not-an-option",
  );
  assertThrows(
    () => parse(["-q"]),
    ArgumentError,
    "unknown option: -q",
  );
});

Deno.test("parse [exposes no private_key field]", () => {
  assertEquals("private_key" in parse([]), false);
});
