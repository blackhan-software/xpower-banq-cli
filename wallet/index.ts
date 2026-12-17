import type { SignerOptions as HWSignerOptions } from "./hw-ledger-wallet.ts";
import type { SignerOptions as PKSignerOptions } from "./pk-wallet.ts";
import { wallet as pk_wallet } from "./pk-wallet.ts";
import { ethers } from "ethers";
import type { SignerAccount } from "./types.ts";
export type { SignerAccount } from "./types.ts";

export type SignerOptions<
  T extends boolean,
> = T extends true ? HWSignerOptions : PKSignerOptions;

/**
 * @dev https://docs.ethers.org/v6/api/wallet/#Wallet
 *
 * @param options for the signer-wallet
 * @param with_pk flag to ensure a private-key (random if none)
 * @returns a signer-wallet and its account-address
 */
export async function wallet<T extends boolean>(
  options: SignerOptions<T> & { ledger?: T },
  with_pk?: boolean,
): Promise<SignerAccount> {
  if (options.ledger) {
    // Load Ledger support lazily so non-Ledger commands/tests do not require
    // the patched @ledgerhq packages.
    const { wallet: ledger_hw } = await import("./hw-ledger-wallet.ts");
    return ledger_hw(options);
  }
  return pk_wallet(extend(options, with_pk));
}
function extend(
  options: PKSignerOptions,
  with_pk?: boolean,
): PKSignerOptions {
  if (!options.private_key && with_pk) {
    const key = new ethers.SigningKey(
      ethers.randomBytes(32),
    );
    return { ...options, private_key: key.privateKey };
  }
  return { ...options };
}
