import { revert_reason_of } from "../../contract/revert-reason.ts";
import { AbiCoder, type ethers, id, isCallException } from "ethers";
import { pow } from "../../pow/index.ts";
import { CommandFailure, failure } from "../types.ts";

export type SendReceiptOptions = {
  to: string;
  signer: ethers.Signer;
  data: string;
  timeout: number;
  gas: object;
};

/**
 * Send a transaction and wait for its receipt, mapping call exceptions to a
 * command failure.
 *
 * @returns the receipt on success, or the failure on failure
 */
export async function send_tx_receipt(
  opts: SendReceiptOptions,
): Promise<ethers.TransactionReceipt | CommandFailure> {
  const { to, signer, data, timeout, gas } = opts;
  try {
    const tx = await signer.sendTransaction({
      data,
      to,
      ...gas,
    });
    const receipt = await tx.wait(1, timeout);
    if (receipt === null) return failure("transaction failed");
    return receipt;
  } catch (e) {
    if (isCallException(e)) {
      return failure(revert_reason_of(e));
    }
    throw e;
  }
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
 * Solve proof-of-work over pre-encoded calldata and send the transaction,
 * returning the confirmed receipt for log inspection.
 *
 * The calldata must end with the uint256 nonce slot (zeroed) that `pow()`
 * overwrites.
 *
 * @returns the receipt on success, or the failure on failure
 */
export async function pow_send_calldata_receipt(opts: {
  pool: ethers.Contract;
  signer: ethers.Signer;
  calldata: string;
  difficulty: bigint;
  timeout: number;
  gas: object;
}): Promise<ethers.TransactionReceipt | CommandFailure> {
  const { pool, signer, calldata, difficulty, timeout, gas } = opts;
  const [data] = await pow(calldata, difficulty, {
    address: signer.getAddress(),
    blockHash: pool.blockHash(),
  }, timeout);
  return await send_tx_receipt({
    to: pool.target as string,
    signer,
    data,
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
  const result = await pow_send_calldata_receipt(opts);
  return result instanceof CommandFailure ? result : null;
}
