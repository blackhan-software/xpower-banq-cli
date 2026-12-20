import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { HD_PATH_RX } from "../function/validation.ts";
import { ArgumentError } from "./types.ts";

export function opt_hd_path(
  args?: Partial<Pick<BanqArgs, "hd_path">>,
): string {
  const arg = args?.hd_path ??
    Deno.env.get("HD_PATH") ??
    "m/44'/60'/0'/0/0";
  if (HD_PATH_RX.test(arg)) {
    return arg;
  }
  throw new ArgumentError(`invalid hd-path: ${arg}`);
}
