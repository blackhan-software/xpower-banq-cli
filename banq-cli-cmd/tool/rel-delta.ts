import { type ethers, isCallException } from "ethers";
import { addressOf as x } from "../../function/address.ts";

type QuoteResult = [bigint | null, bigint | null, ethers.CallExceptionError?];

async function quote(read: () => Promise<QuoteResult>): Promise<QuoteResult> {
  try {
    return await read();
  } catch (e) {
    if (isCallException(e)) {
      return [null, null, e];
    }
    throw e;
  }
}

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
  scale = 1n,
): Promise<QuoteResult> {
  return await quote(async () => {
    const [bid, ask] = await ORACLE.getQuotes(amount, x(source), x(target));
    return [BigInt(bid) * scale, BigInt(ask) * scale];
  });
}
/**
 * @returns right-hand side quote from *feed* (if any)
 */
export async function rhsQuote(
  FEED: ethers.Contract,
  { amount }: { amount: bigint },
): Promise<QuoteResult> {
  return await quote(() => FEED.getQuotes(amount));
}
