import { ArgumentError } from "../arg/types.ts";
import {
  classify_index_error,
  clip_index_message,
  describe_index_error_message,
  IndexError,
} from "../banq-idx/engine/error.ts";

/**
 * A tool failure with a stable machine-readable `reason`.
 */
export class McpError extends Error {
  readonly reason: string;

  constructor(reason: string, message: string) {
    super(message);
    this.name = "McpError";
    this.reason = reason;
  }
}

/**
 * @returns the envelope `reason` for an error thrown by a tool
 */
export function error_reason(e: unknown): string {
  if (e instanceof McpError) return e.reason;
  if (e instanceof ArgumentError) return "invalid_argument";
  if (e instanceof IndexError) return e.reason;
  return classify_index_error(e);
}

/**
 * @returns a human-readable, size-bounded message for an error thrown by a tool
 */
export function error_message(e: unknown): string {
  if (e instanceof McpError) return clip_message(e.message);
  return describe_index_error_message(e);
}

export function clip_message(message: string): string {
  return clip_index_message(message);
}
