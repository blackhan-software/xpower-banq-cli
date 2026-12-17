import type { Result } from "../banq-cli-cmd/types.ts";
import { CommandFailure } from "../banq-cli-cmd/types.ts";

/** True when any result in a command result array represents a failure. */
export function has_failure(results: Result[]): boolean {
  return results.some((result) => result instanceof CommandFailure);
}

/**
 * Convert a command result into a JSON-serializable value.
 *
 * String results are parsed when they already contain JSON (preserving the
 * historical output shape for commands returning `JSON.stringify(...)`), and
 * otherwise kept as plain strings so the output is always valid JSON.
 */
export function encode_json_result(result: Result): unknown {
  if (result instanceof CommandFailure) {
    return { ok: false, error: result.reason };
  }
  if (result === true) return "OK";
  if (result === false) return "!!";
  if (result === null) return null;
  if (typeof result === "string") {
    try {
      return JSON.parse(result);
    } catch {
      return result;
    }
  }
  if (typeof result === "bigint") return result.toString();
  return result;
}

/** Format one result as a single valid JSON line. */
export function format_json_result(result: Result): string {
  return JSON.stringify([encode_json_result(result)]);
}

/** Format one result for human-readable output. */
export function format_text_result(result: Result): string {
  if (result instanceof CommandFailure) {
    return `[!! ${result.reason}]`;
  }
  if (result) {
    return `[${typeof result === "string" ? result : "OK"}]`;
  }
  return "[!!]";
}
