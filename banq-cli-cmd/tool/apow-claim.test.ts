import { assertEquals } from "@std/assert";
import { type Contract, getBytes, keccak256 } from "ethers";
import { supplyData } from "./supply-data.ts";
import { resolve_claim_nonce } from "./apow-claim.ts";

Deno.test("resolve_claim_nonce: v11b mines nonce over supplyData preimage", async () => {
  const block_hash =
    "0x1111111111111111111111111111111111111111111111111111111111111111";
  const pool = {
    supplyDifficultyOf: () => Promise.resolve(1n),
    blockHash: () => Promise.resolve(block_hash),
  } as unknown as Contract;
  const token = "0x0000000000000000000000000000000000000002";
  const to_address = "0x0000000000000000000000000000000000000003";
  const tx_origin = "0x0000000000000000000000000000000000000004";
  const amount = 2000000000000000000n;

  const nonce = await resolve_claim_nonce(
    "v11b",
    pool,
    token,
    to_address,
    tx_origin,
    amount,
    5000,
  );

  const supply = supplyData("v11b", to_address, token, amount);
  const calldata = supply.slice(0, -64) + nonce.toString(16).padStart(64, "0");
  const key = keccak256(
    getBytes(block_hash + tx_origin.slice(2) + calldata.slice(2)),
  );
  assertEquals(key.slice(2, 3), "0");
});
