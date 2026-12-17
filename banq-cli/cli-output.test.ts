import { assertEquals } from "@std/assert";
import { CommandFailure, failure } from "../banq-cli-cmd/types.ts";
import {
  encode_json_result,
  format_json_result,
  format_text_result,
  has_failure,
} from "./cli-output.ts";

Deno.test("cli output: json booleans preserve OK/!! markers", () => {
  assertEquals(format_json_result(true), '["OK"]');
  assertEquals(format_json_result(false), '["!!"]');
});

Deno.test("cli output: json embeds valid JSON strings", () => {
  assertEquals(
    format_json_result('{"APOW":"1"}'),
    '[{"APOW":"1"}]',
  );
  assertEquals(format_json_result("[1,2]"), "[[1,2]]");
});

Deno.test("cli output: json quotes arbitrary strings safely", () => {
  const reason = 'revert "bad\nline"';
  const formatted = format_json_result(reason);
  assertEquals(JSON.parse(formatted), [reason]);
  assertEquals(
    format_json_result("execution reverted"),
    '["execution reverted"]',
  );
});

Deno.test("cli output: failures encode as structured error", () => {
  const failed = failure("insufficient balance");
  assertEquals(failed instanceof CommandFailure, true);
  assertEquals(has_failure([true, failed]), true);
  assertEquals(has_failure([true]), false);
  assertEquals(encode_json_result(failed), {
    ok: false,
    error: "insufficient balance",
  });
  assertEquals(format_text_result(failed), "[!! insufficient balance]");
});

Deno.test("cli output: failure reason has deterministic fallback", () => {
  assertEquals(failure(null).reason, "transaction failed");
  assertEquals(failure("   ").reason, "transaction failed");
  assertEquals(failure("reverted", "fallback").reason, "reverted");
});

Deno.test("cli output: null and bigint are JSON safe", () => {
  assertEquals(format_json_result(null), "[null]");
  assertEquals(format_json_result(123n), '["123"]');
});
