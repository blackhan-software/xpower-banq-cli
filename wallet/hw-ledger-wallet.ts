import { assert } from "../function/assert.ts";
import { ethers } from "ethers";

import { opt_hd_path } from "../arg/opt-hd-path.ts";
import { opt_provider_urls } from "../arg/opt-provider-url.ts";
import { ProviderPool } from "../function/provider-pool.ts";

import type { SignerAccount } from "./types.ts";
export type { SignerAccount } from "./types.ts";

export type SignerOptions = Partial<{
  provider_url: string;
  hd_path: string;
}>;

/**
 * @returns a signer-wallet and its account-address
 */
export async function wallet(
  options?: SignerOptions,
): Promise<SignerAccount> {
  const urls = opt_provider_urls(options);
  const path = opt_hd_path(options);
  ///
  /// import @ledgerhq modules dynamically with actionable diagnostics
  ///
  const { HID, LedgerSigner } = await load_ledger_modules();
  ///
  /// construct signer-account
  ///
  const provider = urls.length === 1
    ? new ethers.JsonRpcProvider(urls[0])
    : createLedgerMultiProvider(urls);
  const signer = new LedgerSigner(HID, provider, path);
  const account = await signer.getAddress();
  assert(account, "missing signer-account");
  ///
  return { signer, account };
}

async function load_ledger_modules() {
  try {
    const hid_module = await import("@ledgerhq/hw-transport-node-hid");
    const signer_module = await import("./hw-ledger-signer.ts");
    return {
      HID: hid_module.default,
      LedgerSigner: signer_module.LedgerSigner,
    };
  } catch (e) {
    throw new Error(
      `Ledger support is unavailable: ${
        e instanceof Error ? e.message : String(e)
      }. Run \`npm install\` (or \`deno install --node-modules-dir=auto\`) and \`python3 npm/postinstall.py node_modules/@ledgerhq/*/package.json\` to prepare @ledgerhq modules.`,
    );
  }
}

function createLedgerMultiProvider(urls: string[]): ethers.AbstractProvider {
  const pool = new ProviderPool(urls);
  const primary = pool.active() as unknown as Record<string, unknown>;

  primary.send = async (method: string, params: unknown[]) => {
    return await pool.send(method, params);
  };

  primary.destroy = () => {
    pool.destroy();
  };

  return primary as unknown as ethers.AbstractProvider;
}
