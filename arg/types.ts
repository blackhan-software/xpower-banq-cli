export type Argument = string | number | bigint | boolean;

export class ArgumentError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ArgumentError";
  }
}
export type Page = {
  page: number | null;
  page_size: number | null;
  page_step: number | null;
  hist_size: number | null;
};
export type Mode =
  | "supply"
  | "borrow";
export const Mode = {
  cap(mode: Mode) {
    return mode === "supply" ? "Supply" : "Borrow";
  },
};
export { RUN_VERSIONS, type RunVersion } from "../contract/version.ts";
import { RUN_VERSIONS, type RunVersion } from "../contract/version.ts";

/**
 * Resolve a contract run name from an explicit value or fallback.
 *
 * @throws {ArgumentError} when the run is not one of {@link RUN_VERSIONS}
 */
export function resolve_run_version(
  value: string | undefined,
  fallback: RunVersion = "v12a",
): RunVersion {
  const arg = value ?? fallback;
  if (typeof arg === "string") {
    const contract_run = arg.toLowerCase();
    if ((RUN_VERSIONS as readonly string[]).includes(contract_run)) {
      return contract_run as RunVersion;
    }
  }
  throw new ArgumentError(`invalid contract-run: ${arg}`);
}
