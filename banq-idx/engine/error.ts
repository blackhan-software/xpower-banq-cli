import { isCallException } from "ethers";

import { revertReason } from "../../contract/revert-reason.ts";

/** Max characters of an error message exposed to model/CLI output. */
export const MAX_ERROR_CHARS = 512;

/**
 * A shared index failure with a stable machine-readable `reason`.
 */
export class IndexError extends Error {
  readonly reason: string;

  constructor(reason: string, message: string) {
    super(message);
    this.name = "IndexError";
    this.reason = reason;
  }
}

export type IndexFailure = {
  reason: string;
  message: string;
  at: string;
};

export type IndexFailureInfo = {
  reason: string;
  message: string;
};

export type IndexErrorDescriber = (error: unknown) => IndexFailureInfo;

export function clip_index_message(message: string): string {
  if (message.length <= MAX_ERROR_CHARS) return message;
  return `${message.slice(0, MAX_ERROR_CHARS - 1)}…`;
}

/**
 * @returns the stable failure reason for an index error
 */
export function classify_index_error(e: unknown): string {
  if (e instanceof IndexError) return e.reason;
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
 * @returns a human-readable, size-bounded message for an index error
 */
export function describe_index_error_message(e: unknown): string {
  if (e instanceof IndexError) return clip_index_message(e.message);
  if (isCallException(e)) return clip_index_message(revertReason(e));
  return clip_index_message(e instanceof Error ? e.message : String(e));
}

export function describe_index_error(e: unknown): IndexFailureInfo {
  return {
    reason: classify_index_error(e),
    message: describe_index_error_message(e),
  };
}
