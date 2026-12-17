import { assert } from "@std/assert";
import { CommandFailure } from "../banq-cli-cmd/types.ts";

/** Assert that a CLI command returned a valid result value. */
export function assert_result(result: unknown): void {
  assert(
    result === null ||
      typeof result === "boolean" ||
      typeof result === "string" ||
      typeof result === "number" ||
      typeof result === "bigint" ||
      result instanceof CommandFailure,
    `unexpected command result: ${String(result)}`,
  );
}
