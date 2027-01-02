import { revert_reason_of } from "../../contract/revert-reason.ts";
import { type ethers, isCallException, MaxUint256 } from "ethers";
import { opt_timeout } from "../../arg/opt-timeout.ts";
import type { GasOptions } from "../../arg/opt-gas.ts";
import { type CommandFailure, failure } from "../types.ts";

/**
 * Approve token allowance if current allowance is insufficient.
 *
 * @returns null on success, or the failure on failure
 */
export async function approve(
  token: ethers.Contract,
  spender: string,
  value: bigint,
  account: string,
  gas: GasOptions,
  timeout: number = opt_timeout(),
): Promise<CommandFailure | null> {
  const allowance = await token.allowance(account, spender);
  if (value > allowance) {
    try {
      const tx = await token.approve(spender, MaxUint256, gas);
      await tx.wait(1, timeout);
    } catch (e) {
      if (isCallException(e)) {
        return failure(revert_reason_of(e));
      }
      throw e;
    }
  }
  return null;
}
export default approve;
