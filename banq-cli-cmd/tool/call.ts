import { isCallException } from "ethers";
import type { Argument } from "../../arg/types.ts";
import { revert_reason_of } from "../../contract/revert-reason.ts";
import { BROADCAST, type CommandResult, failure } from "../types.ts";

export async function call(
  fn: () => Promise<unknown>,
  args: Argument[],
): Promise<CommandResult> {
  try {
    await fn();
  } catch (e) {
    if (isCallException(e)) {
      return [args, [failure(revert_reason_of(e))]];
    }
    throw e;
  }
  return [args, [BROADCAST]];
}
