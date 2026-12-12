import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { resolve_run_version, type RunVersion } from "./types.ts";

export function opt_contract_run(
  args?: Partial<Pick<BanqArgs, "contract_run">>,
): {
  contract_run: RunVersion;
} {
  const arg = args?.contract_run ?? Deno.env.get("CONTRACT_RUN") ?? "v11c";
  return { contract_run: resolve_run_version(arg) };
}
