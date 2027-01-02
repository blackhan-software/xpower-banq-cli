import { isCallException } from "ethers";
import type { Argument } from "../../arg/types.ts";
import { opt_timeout } from "../../arg/opt-timeout.ts";
import { revert_reason_of } from "../../contract/revert-reason.ts";
import { BROADCAST, type CommandResult, failure } from "../types.ts";

type WaitableTx = {
  wait(confirmations?: number, timeout?: number): Promise<unknown>;
};

function is_waitable_tx(value: unknown): value is WaitableTx {
  return value !== null && typeof value === "object" &&
    typeof (value as { wait?: unknown }).wait === "function";
}

export async function call(
  fn: () => Promise<unknown>,
  args: Argument[],
  timeout: number = opt_timeout(),
): Promise<CommandResult> {
  try {
    const result = await fn();
    if (is_waitable_tx(result)) {
      await result.wait(1, timeout);
    }
  } catch (e) {
    if (isCallException(e)) {
      return [args, [failure(revert_reason_of(e))]];
    }
    throw e;
  }
  return [args, [BROADCAST]];
}
