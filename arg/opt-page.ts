import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { ArgumentError, type Page } from "./types.ts";

export function opt_page(
  args?: Partial<
    Pick<BanqArgs, "page" | "page_size" | "page_step" | "hist_size">
  >,
): Page {
  return {
    page: page_number(args?.page ?? null, "page"),
    page_size: page_number(args?.page_size ?? null, "page-size", true),
    page_step: page_number(args?.page_step ?? null, "page-step", true),
    hist_size: page_number(args?.hist_size ?? null, "hist-size", true),
  };
}

function page_number(
  arg: unknown,
  label: string,
  positive = false,
): number | null {
  if (arg === null) {
    return null;
  }
  if (
    typeof arg === "number" && Number.isInteger(arg) &&
    (!positive || arg > 0)
  ) {
    return arg;
  }
  throw new ArgumentError(`invalid ${label}: ${arg}`);
}
