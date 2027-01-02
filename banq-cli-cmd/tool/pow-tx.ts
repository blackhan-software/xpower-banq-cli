import { revert_reason_of } from "../../contract/revert-reason.ts";
import { AbiCoder, type ethers, id, isCallException } from "ethers";
import { pow } from "../../pow/index.ts";
import { type CommandFailure, failure } from "../types.ts";

/**
 * Encode calldata, solve proof-of-work, and send transaction.
 *
 * Used by supply and borrow commands which share identical PoW patterns
 * (selector + address + uint256 + nonce).
 *
 * @returns null on success, or the failure on failure
 */
export async function pow_send(opts: {
  pool: ethers.Contract;
  signer: ethers.Signer;
  selector: string;
  token: string;
  value: bigint;
  difficulty: bigint;
  timeout: number;
  gas: object;
}): Promise<CommandFailure | null> {
  const { pool, signer, selector, token, value, difficulty, timeout, gas } =
    opts;
  const sig = id(selector).slice(0, 10);
  const params = AbiCoder.defaultAbiCoder().encode(
    ["address", "uint256", "uint256"],
    [token, value, 0n], // nonce
  );
  const [data] = await pow(sig + params.slice(2), difficulty, {
    address: signer.getAddress(),
    blockHash: pool.blockHash(),
  }, timeout);
  try {
    const tx = await signer.sendTransaction({
      data,
      to: pool.target as string,
      ...gas,
    });
    await tx.wait(1, timeout);
  } catch (e) {
    if (isCallException(e)) {
      return failure(revert_reason_of(e));
    }
    throw e;
  }
  return null;
}
