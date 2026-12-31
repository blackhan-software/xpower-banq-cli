import { parseArgs } from "../function/parse-args.ts";

export type McpArgs = {
  mainnet: boolean;
  testnet: boolean;
  help: boolean;
  version: boolean;
  list_tools: boolean;
  list_skills: boolean;
  print_skill?: string;
  rpc: string[];
  run?: string;
  network?: string;
};

export function parse(argv: string[]): McpArgs {
  return parseArgs(argv, {
    boolean: [
      "mainnet",
      "testnet",
      "help",
      "version",
      "list_tools",
      "list_skills",
    ],
    string: ["rpc", "run", "network", "print-skill"],
    collect: ["rpc"],
    alias: {
      h: "help",
      v: "version",
      V: "run",
      n: "network",
      "list-tools": "list_tools",
      "list-skills": "list_skills",
      "print-skill": "print_skill",
    },
    default: {
      mainnet: false,
      testnet: false,
      help: false,
      version: false,
      list_tools: false,
      list_skills: false,
    },
  }) as McpArgs;
}
