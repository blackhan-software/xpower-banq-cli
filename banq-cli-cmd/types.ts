import type { Argument } from "../arg/types.ts";
export type { Argument };
import { ArgumentError } from "../arg/types.ts";
export { ArgumentError };

/** A failed command result (for example an on-chain revert). */
export class CommandFailure {
  readonly ok = false as const;
  constructor(readonly reason: string) {}
  toString(): string {
    return this.reason;
  }
}

export type CommandResult = [Argument[], Result[]];
export type Result = Argument | null | CommandFailure;

export const BROADCAST = true;
export const DRY_RUN = false;

/** Normalize a failure reason with a deterministic fallback message. */
export function failure(
  reason: string | null | undefined,
  fallback = "transaction failed",
): CommandFailure {
  const message = (reason ?? "").trim();
  return new CommandFailure(message === "" ? fallback : message);
}
