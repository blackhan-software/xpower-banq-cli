import { AbiCoder, type Addressable, ethers, id } from "ethers";
import { RUN_VERSIONS, type RunVersion } from "../../contract/version.ts";
import { MAX_UINT40 } from "../../constant/index.ts";

/**
 * @returns the encoded data for supplying to a pool
 */
export function supplyData(
  run: RunVersion,
  account: string,
  token: string | Addressable,
  amount: bigint,
): string {
  if (RUN_VERSIONS.indexOf(run) < RUN_VERSIONS.indexOf("v11c")) {
    const selector = id("supply(address,address,uint256,uint256)");
    const args = AbiCoder.defaultAbiCoder().encode(
      ["address", "address", "uint256", "uint256", "uint256"],
      [account, token, amount, ethers.MaxUint256, 0n], // nonce
    );
    return selector.slice(0, 10) + args.slice(2);
  }
  const selector = id("supply(address,address,uint256,uint40)");
  const args = AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "uint256", "uint40", "uint256"],
    [account, token, amount, MAX_UINT40, 0n], // nonce
  );
  return selector.slice(0, 10) + args.slice(2);
}
export default supplyData;
