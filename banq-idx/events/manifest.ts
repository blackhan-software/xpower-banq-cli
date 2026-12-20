import type { Config } from "../../cfg/types.ts";
import type { EventContractManifest } from "./source.ts";

/**
 * Build the historical contract set from active pool configuration plus any
 * explicitly retained retired deployments.
 */
export function event_contracts_from_config(
  config: Config,
): EventContractManifest[] {
  const out: EventContractManifest[] = [];
  for (const [pool, runs] of Object.entries(config.contracts.pools)) {
    for (const [run, address] of Object.entries(runs)) {
      if (address === undefined) continue;
      out.push({
        address,
        run: run as EventContractManifest["run"],
        family: "pool",
        pool,
      });
    }
  }
  for (const entry of config.events?.contracts ?? []) {
    out.push({ ...entry });
  }
  return out;
}
