import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { address_by, prefix_by } from "../env/find-by.ts";
import { as_bigint } from "../function/as-bigint.ts";
import { opt_contract_run } from "./opt-contract-run.ts";
import { ArgumentError } from "./types.ts";

export function opt_pool(
  args?: Partial<Pick<BanqArgs, "contract_run" | "pool">>,
): {
  address: bigint;
  name: string;
} {
  const arg = args?.pool ?? "P000";
  // find pool-address by name
  if (typeof arg === "string") {
    const name = arg.toUpperCase();
    const { contract_run } = opt_contract_run(args);
    const address = address_by(name, contract_run);
    if (address !== undefined) {
      return { address, name };
    }
  }
  const address = typeof arg === "bigint" ? arg : as_bigint(arg);
  // find pool-id by address
  if (address !== undefined) {
    const name = prefix_by(address);
    if (name !== undefined) {
      return { address, name };
    }
  }
  throw new ArgumentError(`invalid pool: ${arg}`);
}
