import { ethers } from "ethers";

/** Strip control characters and bound display text length. */
export function clean(text: unknown, max = 64): string {
  const value = typeof text === "string" ? text : String(text);
  // deno-lint-ignore no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim().slice(
    0,
    max,
  );
}

/** Return a checksummed address. */
export function checksum(address: string): string {
  return ethers.getAddress(address);
}

/** True for the zero address. */
export function is_zero(address: string): boolean {
  return /^0x0{40}$/i.test(address);
}

/** Run an async mapper with bounded concurrency, preserving order. */
export async function map_limit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        out[index] = await fn(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return out;
}

/** Format raw integer units with `decimals` without floating point. */
export function format_units(raw: bigint, decimals: number): string {
  if (decimals <= 0) return raw.toString();
  const negative = raw < 0n;
  const digits = (negative ? -raw : raw).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, -decimals);
  const frac = digits.slice(-decimals).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}.${frac.length === 0 ? "0" : frac}`;
}

/** Convert unix seconds to an ISO timestamp. */
export function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

/** Promise-based sleep helper. */
export function sleep_ms(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
