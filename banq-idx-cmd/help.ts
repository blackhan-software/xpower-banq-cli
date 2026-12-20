import { COMMANDS } from "./router.ts";

export default function help(): string {
  return [
    `banq-idx — indexing diagnostics and operations`,
    "",
    "Usage:",
    "  banq-idx [--mainnet|--testnet|--network <net>] [--rpc <url>]... [--run <version>] <command> [options]",
    "",
    `Commands: ${COMMANDS.join(", ")}`,
    "",
    "Global options:",
    "  --mainnet, --testnet, --network <name>  Network selection (default mainnet; env BANQ_IDX_NETWORK)",
    "  --rpc <url>, -r <url>                   Replace the provider ring (repeatable)",
    "  --run, -V <version>                     Contract run (default config)",
    "  --json, -j                              Emit stable JSON data on stdout",
    "  --list-commands                         Print command names",
    "  --version, -v                           Print version",
    "  --help, -h                              Show this help",
    "",
    "Commands:",
    "  status [--json]                         Show network/provider/cache inventory (read-only)",
    "  doctor [--json]                         Run active indexing health checks",
  ].join("\n");
}
