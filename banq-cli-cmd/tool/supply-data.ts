import { AbiCoder, type Addressable, id } from "ethers";
import type { RunVersion } from "../../contract/version.ts";
import { MAX_UINT40 } from "../../constant/index.ts";

/**
 * @returns the encoded data for supplying to a pool
 */
export function supplyData(
  _run: RunVersion,
  account: string,
  token: string | Addressable,
  amount: bigint,
): string {
  const selector = id("supply(address,address,uint256,uint40)");
  const args = AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "uint256", "uint40", "uint256"],
    [account, token, amount, MAX_UINT40, 0n], // nonce
  );
  return selector.slice(0, 10) + args.slice(2);
}
export default supplyData;
