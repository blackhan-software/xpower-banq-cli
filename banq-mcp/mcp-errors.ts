import { isCallException } from "ethers";

import { ArgumentError } from "../arg/types.ts";
import { revertReason } from "../contract/revert-reason.ts";

/** Max characters of an error message exposed to the model. */
const MAX_ERROR_CHARS = 512;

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
  if (isCallException(e)) return "revert";
  if (e instanceof Error && /timeout|timed out/i.test(e.message)) {
    return "timeout";
  }
  if (
    e instanceof Error &&
    /could not coalesce|providers exhausted|econnrefused|econnreset|fetch failed|network error|missing response|bad gateway|service unavailable/i
      .test(e.message)
  ) {
    return "rpc_unavailable";
  }
  return "internal";
}

/**
 * @returns a human-readable, size-bounded message for an error thrown by a tool
 */
export function error_message(e: unknown): string {
  if (e instanceof McpError) return clip(e.message);
  if (isCallException(e)) return clip(revertReason(e));
  return clip(e instanceof Error ? e.message : String(e));
}

export function clip_message(message: string): string {
  return clip(message);
}

function clip(message: string): string {
  if (message.length <= MAX_ERROR_CHARS) return message;
  return `${message.slice(0, MAX_ERROR_CHARS - 1)}…`;
}
