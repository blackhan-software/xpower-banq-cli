import { assertEquals, assertThrows } from "@std/assert";

import { decode_cursor, encode_cursor } from "./cursor.ts";
import { IndexError } from "../engine/error.ts";

function payload() {
  return {
    v: 1 as const,
    chain_id: 43113,
    query: {
      types: ["pool.supply"],
      from_block: 10,
      to_block: 100,
      order: "desc" as const,
      limit: 25,
      range_defaulted: true,
    },
    anchor: { block: 100, hash: `0x${"12".repeat(32)}` },
    position: { block: 50, after_log: 3 },
  };
}

Deno.test("event cursor: round trips and binds the chain", () => {
  const token = encode_cursor(payload());
  const decoded = decode_cursor(token, 43113);
  assertEquals(decoded.query.types, ["pool.supply"]);
  assertEquals(decoded.position, { block: 50, after_log: 3 });
  assertEquals(decoded.anchor.block, 100);
});

Deno.test("event cursor: rejects another chain and tampering", () => {
  const token = encode_cursor(payload());
  assertThrows(() => decode_cursor(token, 43114), IndexError, "chain");
  const parts = token.split(".");
  parts[2] = "0000000000000000";
  assertThrows(
    () => decode_cursor(parts.join("."), 43113),
    IndexError,
    "checksum",
  );
});

Deno.test("event cursor: rejects malformed positions", () => {
  const bad = payload();
  bad.position.block = 101;
  assertThrows(
    () => decode_cursor(encode_cursor(bad), 43113),
    IndexError,
    "outside",
  );
  assertThrows(() => decode_cursor("nope", 43113), IndexError, "format");
});
