import { type ethers, isCallException } from "ethers";
import { addressOf as x } from "../../function/address.ts";

/**
 * @returns left-hand side quote from *oracle* (if any)
 */
export async function lhsQuote(
  ORACLE: ethers.Contract,
  { amount, source, target }: {
    amount: bigint;
    source: bigint;
    target: bigint;
  },
): Promise<[bigint | null, bigint | null, ethers.CallExceptionError]> {
  try {
    return await ORACLE.getQuotes(amount, x(source), x(target));
  } catch (e) {
    if (isCallException(e)) {
      return [null, null, e];
    }
    throw e;
  }
}
/**
 * @returns right-hand side quote from *feed* (if any)
 */
export async function rhsQuote(
  FEED: ethers.Contract,
  { amount }: { amount: bigint },
): Promise<[bigint | null, bigint | null, ethers.CallExceptionError]> {
  try {
    return await FEED.getQuotes(amount);
  } catch (e) {
    if (isCallException(e)) {
      return [null, null, e];
    }
    throw e;
  }
}
