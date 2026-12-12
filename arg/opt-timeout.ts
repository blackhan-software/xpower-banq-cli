import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { ArgumentError } from "./types.ts";

export function opt_timeout(
  args?: Partial<Pick<BanqArgs, "timeout">>,
): number {
  const arg = args?.timeout ?? 60_000;
  if (typeof arg === "number" && arg >= 0) {
    return arg;
  }
  throw new ArgumentError(`invalid timeout: ${arg}`);
}
