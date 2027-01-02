import { assertEquals } from "@std/assert";
import { ethers } from "ethers";

import type { BanqArgs } from "../../banq-cli/cli-args.ts";
import { prepare_token_command } from "./token-command.ts";

const TOKEN_A = "0x1000000000000000000000000000000000000002";
const TOKEN_B = "0x1000000000000000000000000000000000000003";
const ORACLE = "0x100000000000000000000000000000000000000a";
const ACMA = "0x100000000000000000000000000000000000000b";
const KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const IFACE = new ethers.Interface([
  "function tokens() view returns (address[])",
  "function oracle() view returns (address)",
  "function authority() view returns (address)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
]);
const SEL = {
  tokens: IFACE.getFunction("tokens")!.selector,
  oracle: IFACE.getFunction("oracle")!.selector,
  authority: IFACE.getFunction("authority")!.selector,
  symbol: IFACE.getFunction("symbol")!.selector,
  decimals: IFACE.getFunction("decimals")!.selector,
};

function encode_result(signature: string, values: unknown[]): string {
  const fragment = IFACE.getFunction(signature)!;
  return IFACE.encodeFunctionResult(fragment, values);
}

function start_rpc(): { url: string; shutdown: () => Promise<void> } {
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (request) => {
      const body = await request.json();
      const one = (
        item: { id?: unknown; method?: string; params?: unknown[] },
      ) => {
        let result: unknown = "0x0";
        if (item.method === "eth_chainId") {
          result = "0x" + (43113).toString(16);
        } else if (item.method === "eth_call") {
          const tx = (item.params?.[0] ?? {}) as {
            to?: string;
            data?: string;
          };
          const data = String(tx.data ?? "0x");
          const to = String(tx.to ?? "").toLowerCase();
          const selector = data.slice(0, 10);
          if (selector === SEL.tokens) {
            result = encode_result("tokens()", [[TOKEN_A, TOKEN_B]]);
          } else if (selector === SEL.oracle) {
            result = encode_result("oracle()", [ORACLE]);
          } else if (selector === SEL.authority) {
            result = encode_result("authority()", [ACMA]);
          } else if (selector === SEL.symbol) {
            result = encode_result(
              "symbol()",
              [to === TOKEN_A.toLowerCase() ? "APOW" : "XPOW"],
            );
          } else if (selector === SEL.decimals) {
            result = encode_result("decimals()", [6n]);
          }
        }
        return { jsonrpc: "2.0", id: item.id ?? null, result };
      };
      return Response.json(
        Array.isArray(body) ? body.map(one) : one(body),
      );
    },
  );
  return {
    url: `http://127.0.0.1:${server.addr.port}`,
    shutdown: () => server.shutdown(),
  };
}

Deno.test(
  "prepare_token_command: preserves exact decimal amount beyond 2^53",
  { permissions: { env: true, net: true } },
  async () => {
    const rpc = start_rpc();
    try {
      const args = {
        contract_run: "v12a",
        provider_url: rpc.url,
        private_key: KEY,
      } as unknown as BanqArgs;
      const result = await prepare_token_command(
        args,
        { address: 0n, symbol: "APOW" },
        "9007199254740993.123456",
        0n,
      );
      assertEquals(result.symbol, "APOW");
      assertEquals(result.token, BigInt(TOKEN_A));
      assertEquals(result.value, 9007199254740993123456n);
    } finally {
      await rpc.shutdown();
    }
  },
);
