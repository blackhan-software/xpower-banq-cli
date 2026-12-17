import type { CallExceptionError } from "ethers";

/**
 * @returns human-readable revert message, preferring a decoded custom error
 */
export function revertReason(e: CallExceptionError): string {
  if (e.revert !== null && e.revert.name !== "Error") {
    const { name, args } = e.revert;
    return `${name}(${args.map(String).join(", ")})`;
  }
  return e.reason ?? e.shortMessage;
}

/**
 * @returns a non-empty revert message for user/CLI output, filtering out
 * generic ethers placeholders such as bare `revert`.
 */
export function revert_reason_of(e: CallExceptionError): string {
  const reason = revertReason(e)?.trim();
  if (reason && reason !== "revert" && reason !== "CALL_EXCEPTION") {
    return reason;
  }
  return "transaction failed";
}
