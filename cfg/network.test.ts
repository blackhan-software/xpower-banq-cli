import { assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "../arg/types.ts";
import { resolve_network } from "./network.ts";

Deno.test("network: defaults to mainnet", () => {
  assertEquals(
    resolve_network({}, { get_env: () => undefined }),
    "mainnet",
  );
  assertEquals(
    resolve_network({}, {
      env_name: "BANQ_MCP_NETWORK",
      get_env: () => undefined,
    }),
    "mainnet",
  );
});

Deno.test("network: flags, option, and env resolve", () => {
  const env: Record<string, string> = {
    BANQ_NETWORK: "testnet",
    BANQ_MCP_NETWORK: "testnet",
  };
  const get_env = (name: string) => env[name];
  assertEquals(resolve_network({ testnet: true }, { get_env }), "testnet");
  assertEquals(resolve_network({ mainnet: true }, { get_env }), "mainnet");
  assertEquals(
    resolve_network({ network: " TestNet " }, { get_env: () => undefined }),
    "testnet",
  );
  assertEquals(resolve_network({}, { get_env }), "testnet");
  assertEquals(
    resolve_network({}, { env_name: "BANQ_MCP_NETWORK", get_env }),
    "testnet",
  );
  assertEquals(
    resolve_network({ mainnet: true }, {
      env_name: "BANQ_MCP_NETWORK",
      get_env,
    }),
    "mainnet",
  );
});

Deno.test("network: conflict and invalid values throw", () => {
  assertThrows(
    () => resolve_network({ mainnet: true, testnet: true }),
    ArgumentError,
    "conflicting networks",
  );
  assertThrows(
    () => resolve_network({ network: "fuji" }, { get_env: () => undefined }),
    ArgumentError,
    "invalid network: fuji",
  );
  assertThrows(
    () =>
      resolve_network({}, {
        env_name: "BANQ_MCP_NETWORK",
        get_env: () => "fuji",
      }),
    ArgumentError,
    "invalid network: fuji",
  );
});
