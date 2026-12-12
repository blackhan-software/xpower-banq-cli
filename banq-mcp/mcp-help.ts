export const USAGE = `Usage: banq-mcp [options]

Read-only MCP server for the banq lending protocol. stdout carries JSON-RPC
frames only; every diagnostic goes to stderr.

Options:
  --mainnet                 serve Avalanche C-Chain (43114)
  --testnet                 serve Fuji (43113)
  --network mainnet|testnet network (default: mainnet)
  --rpc URL                 override the provider ring (repeatable; replaces
                            the built-in ring)
  --run v11a|v11b|v11c      contract run (default: config)
  --list-tools              print the tool catalogue to stderr, then exit
  --version                 print the version to stderr, then exit
  --help                    print this help to stderr, then exit

Environment:
  BANQ_MCP_NETWORK          mainnet | testnet (fallback when no network
                            flag is given)
  BANQ_MCP_HOLDERS_PREWARM  set to 0/false/off to skip startup holder-index
                            prewarm (get_holders still indexes on demand)

The host spawns this binary directly; there is no \`banq mcp\` subcommand.`;

export default function help(): void {
  console.error(USAGE);
}
