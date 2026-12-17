import { assertEquals } from "@std/assert";
import { emit_line, emit_record } from "./stream-output.ts";

Deno.test("stream output: emit_record writes one JSON line with bigint encoding", () => {
  const lines: string[] = [];
  emit_record({ amount: 5n, nested: { time: 2n }, ok: true }, (line) => {
    lines.push(line);
  });
  assertEquals(lines.length, 1);
  const parsed = JSON.parse(
    lines[0],
    (_key, value) =>
      typeof value === "string" && /^-?\d+n$/.test(value)
        ? value.slice(0, -1)
        : value,
  );
  assertEquals(parsed, {
    amount: "5",
    nested: { time: "2" },
    ok: true,
  });
});

Deno.test("stream output: emit_line writes exactly the provided line", () => {
  const lines: string[] = [];
  emit_line("[ ⚡ ] amount=1", (line) => lines.push(line));
  emit_line("second\nline", (line) => lines.push(line));
  assertEquals(lines, ["[ ⚡ ] amount=1", "second\nline"]);
});
