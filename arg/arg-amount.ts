import { type Argument, ArgumentError } from "./types.ts";

const DECIMAL_RX = /^\d+(?:\.\d+)?$/;

export function arg_amount(
  rest: Argument[],
  fallback?: number | string,
): number | string {
  const arg = rest.shift() ?? fallback;
  if (typeof arg === "undefined") {
    throw new ArgumentError("insufficient arguments");
  }
  if (typeof arg === "number") {
    if (!Number.isFinite(arg) || arg < 0) {
      throw new ArgumentError(`invalid amount: ${arg}`);
    }
    return arg;
  }
  if (typeof arg === "string" && DECIMAL_RX.test(arg)) {
    return arg;
  }
  throw new ArgumentError(`invalid amount: ${arg}`);
}
