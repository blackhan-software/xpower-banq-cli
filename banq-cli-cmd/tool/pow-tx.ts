import { revert_reason_of } from "../../contract/revert-reason.ts";
import { AbiCoder, type ethers, id, isCallException } from "ethers";
import { pow } from "../../pow/index.ts";
import { type CommandFailure, failure } from "../types.ts";

/**
 * Send a mined transaction and wait for its receipt, mapping call exceptions
 * to a command failure.
 *
 * @returns null on success, or the failure on failure
 */
async function send_pow_tx(opts: {
  pool: ethers.Contract;
  signer: ethers.Signer;
  data: string;
  timeout: number;
  gas: object;
}): Promise<CommandFailure | null> {
  const { pool, signer, data, timeout, gas } = opts;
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
  return await pow_send_calldata({
    pool,
    signer,
    calldata: sig + params.slice(2),
    difficulty,
    timeout,
    gas,
  });
}

/**
 * Solve proof-of-work over pre-encoded calldata and send the transaction.
 *
 * The calldata must end with the uint256 nonce slot (zeroed) that `pow()`
 * overwrites.
 *
 * @returns null on success, or the failure on failure
 */
export async function pow_send_calldata(opts: {
  pool: ethers.Contract;
  signer: ethers.Signer;
  calldata: string;
  difficulty: bigint;
  timeout: number;
  gas: object;
}): Promise<CommandFailure | null> {
  const { pool, signer, calldata, difficulty, timeout, gas } = opts;
  const [data] = await pow(calldata, difficulty, {
    address: signer.getAddress(),
    blockHash: pool.blockHash(),
  }, timeout);
  return await send_pow_tx({ pool, signer, data, timeout, gas });
}
