import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { ArgumentError } from "./types.ts";

function percent_of(
  arg: unknown,
  fallback: number,
  label: string,
): number {
  const value = arg ?? fallback;
  if (typeof value === "number" && value >= 0) {
    return value / 100.0;
  }
  throw new ArgumentError(`invalid ${label}: ${value}`);
}

export function opt_percent(
  args?: Partial<Pick<BanqArgs, "percent">>,
): number {
  return percent_of(args?.percent, 0, "percent");
}
export function opt_percent_min(
  args?: Partial<Pick<BanqArgs, "percent_min">>,
): number {
  return percent_of(args?.percent_min, 3, "percent-min");
}
export function opt_percent_max(
  args?: Partial<Pick<BanqArgs, "percent_max">>,
): number {
  return percent_of(args?.percent_max, 100, "percent-max");
}
