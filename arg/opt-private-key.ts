import { ethers } from "ethers";
import { ArgumentError } from "./types.ts";

/**
 * @security Set PRIVATE_KEY via a space-prefixed export (to skip shell
 * history). The CLI no longer accepts a private-key argument.
 */
export function opt_private_key(
  args?: Partial<{ private_key: string }>,
): string {
  const arg = args?.private_key ?? Deno.env.get("PRIVATE_KEY");
  if (typeof arg === "string") {
    const prefix = !arg.match(/^0x/i) ? "0x" : "";
    if (ethers.isHexString(prefix + arg, 32)) {
      return prefix + arg;
    }
  }
  throw new ArgumentError(`invalid private-key`);
}
