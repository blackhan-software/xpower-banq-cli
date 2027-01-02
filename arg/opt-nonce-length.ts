import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { ArgumentError } from "./types.ts";

export function opt_nonce_length(
  args?: Partial<Pick<BanqArgs, "nonce_length">>,
): {
  nonce_length: number;
} {
  const arg = args?.nonce_length ?? 8;
  if (typeof arg === "number" && Number.isInteger(arg) && arg >= 8) {
    return { nonce_length: arg };
  }
  throw new ArgumentError(
    `invalid nonce-length: ${arg} (minimum 8)`,
  );
}
