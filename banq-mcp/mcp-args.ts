import { parseArgs } from "../function/parse-args.ts";

export type McpArgs = {
  mainnet: boolean;
  testnet: boolean;
  help: boolean;
  version: boolean;
  list_tools: boolean;
  rpc: string[];
  run?: string;
  network?: string;
};

export function parse(argv: string[]): McpArgs {
  return parseArgs(argv, {
    boolean: ["mainnet", "testnet", "help", "version", "list_tools"],
    string: ["rpc", "run", "network"],
    collect: ["rpc"],
    alias: {
      h: "help",
      v: "version",
      V: "run",
      n: "network",
      "list-tools": "list_tools",
    },
    default: {
      mainnet: false,
      testnet: false,
      help: false,
      version: false,
      list_tools: false,
    },
  }) as McpArgs;
}
