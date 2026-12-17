import { as_bigint } from "../function/as-bigint.ts";

export type PoolEnvEntry = {
  name: string;
  address: bigint;
};

/** Parse `P###_ADDRESS_<run>` pool entries from an environment snapshot. */
export function pool_address_entries(
  entries: Record<string, string>,
  run: string,
  only?: ReadonlySet<string>,
): PoolEnvEntry[] {
  const pool_rx = new RegExp(`^P\\d+_ADDRESS_${run}$`);
  const out: PoolEnvEntry[] = [];
  for (const [key, value] of Object.entries(entries)) {
    if (!pool_rx.test(key)) continue;
    const name = key.slice(0, key.indexOf("_"));
    if (only !== undefined && !only.has(name)) continue;
    const address = as_bigint(value);
    if (address === undefined) continue;
    out.push({ name, address });
  }
  return out;
}

/** Parse per-pool CAPS override addresses for `run`. */
export function caps_override_addresses(
  entries: Record<string, string>,
  run: string,
): bigint[] {
  const rx = new RegExp(`^P\\d+_CAPS_ADDRESS_${run}$`);
  const out: bigint[] = [];
  for (const [key, value] of Object.entries(entries)) {
    if (!rx.test(key)) continue;
    const address = as_bigint(value);
    if (address !== undefined) out.push(address);
  }
  return out;
}

/** Parse `{ROLE}_ADDRESS` contact labels from an environment snapshot. */
export function contact_address_labels(
  entries: Record<string, string>,
): [bigint, string][] {
  const out: [bigint, string][] = [];
  for (const [key, value] of Object.entries(entries)) {
    if (!key.endsWith("_ADDRESS")) continue;
    const address = as_bigint(value);
    if (address !== undefined) {
      out.push([address, key.slice(0, -"_ADDRESS".length)]);
    }
  }
  return out;
}
