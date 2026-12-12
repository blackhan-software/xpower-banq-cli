import { opt_private_key } from "../arg/opt-private-key.ts";
import { opt_provider_urls } from "../arg/opt-provider-url.ts";
import { provider_ring } from "../function/provider.ts";

import { assert } from "../function/assert.ts";
import { ethers } from "ethers";

import type { SignerAccount } from "./types.ts";
export type { SignerAccount } from "./types.ts";

export type SignerOptions = Partial<{
  provider_url: string;
  private_key: string;
}>;

/**
 * @returns a signer-wallet and its account-address
 */
export async function wallet(
  options?: SignerOptions,
): Promise<SignerAccount> {
  const urls = opt_provider_urls(options);
  const pk = opt_private_key(options);
  ///
  /// construct signer-account
  ///
  const ring = provider_ring(urls);
  const provider = ring.provider;
  globalThis.addEventListener("unload", () => ring.destroy());
  const wallet = new ethers.Wallet(pk, provider);
  const account = await wallet.getAddress();
  assert(account, "missing signer-account");
  ///
  return { signer: wallet, account };
}
