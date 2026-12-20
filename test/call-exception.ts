import { makeError } from "ethers";

export function call_exception(
  reason: string,
  action: "call" | "estimateGas" = "call",
) {
  return makeError("revert", "CALL_EXCEPTION", {
    action,
    data: "0x",
    reason,
    transaction: {
      to: "0x0000000000000000000000000000000000000000",
      data: "0x",
    },
    invocation: null,
    revert: null,
  });
}
