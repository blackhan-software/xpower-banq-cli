import type { BanqArgs } from "../banq-cli/cli-args.ts";

export function opt_decrease(
  args?: Partial<Pick<BanqArgs, "dec" | "decrease">>,
): {
  decrease: boolean;
} {
  if (args?.dec || args?.decrease) {
    return { decrease: true };
  }
  return { decrease: false };
}
