import type { BanqArgs } from "./cli-args.ts";
import type { Command } from "./cli-types.ts";
import type { CommandResult } from "../banq-cli-cmd/types.ts";

export type CommandFn = (
  args: BanqArgs,
) => Promise<CommandResult> | CommandResult;

export type LazyCommandFn = () => Promise<{
  command: CommandFn;
}>;

export type CommandSpec = {
  name: Command;
  aliases: readonly string[];
  summary: string;
  hidden?: boolean;
  loader: LazyCommandFn;
};

/** Single source of truth for command names, aliases and lazy loaders. */
export const COMMAND_SPECS: readonly CommandSpec[] = [
  {
    name: "pass",
    aliases: ["pa"],
    summary: "Pass positional arguments through",
    hidden: true,
    loader: () => import("../banq-cli-cmd/pass-arguments.ts"),
  },
  {
    name: "supply",
    aliases: ["su"],
    summary: "Supply tokens into pool",
    loader: () => import("../banq-cli-cmd/supply-tokens.ts"),
  },
  {
    name: "borrow",
    aliases: ["bo"],
    summary: "Borrow tokens from pool",
    loader: () => import("../banq-cli-cmd/borrow-tokens.ts"),
  },
  {
    name: "settle",
    aliases: ["se"],
    summary: "Settle tokens into pool",
    loader: () => import("../banq-cli-cmd/settle-tokens.ts"),
  },
  {
    name: "redeem",
    aliases: ["re"],
    summary: "Redeem tokens from pool",
    loader: () => import("../banq-cli-cmd/redeem-tokens.ts"),
  },
  {
    name: "liquidate",
    aliases: ["li"],
    summary: "Liquidate victim's funds",
    loader: () => import("../banq-cli-cmd/liquidate-user.ts"),
  },
  {
    name: "refresh",
    aliases: ["rf"],
    summary: "Refresh pair's price feed",
    loader: () => import("../banq-cli-cmd/refresh-oracle.ts"),
  },
  {
    name: "retwap",
    aliases: ["rt"],
    summary: "Re-TWAP pair's price feed",
    loader: () => import("../banq-cli-cmd/retwap-oracle.ts"),
  },
  {
    name: "reindex",
    aliases: ["ri"],
    summary: "Re-index token positions",
    loader: () => import("../banq-cli-cmd/reindex-tokens.ts"),
  },
  {
    name: "health-of",
    aliases: ["ho"],
    summary: "Health of user positions",
    loader: () => import("../banq-cli-cmd/health-of-user.ts"),
  },
  {
    name: "rates-of",
    aliases: ["ro"],
    summary: "Interest rates of tokens",
    loader: () => import("../banq-cli-cmd/rates-of-token.ts"),
  },
  {
    name: "xpow-init",
    aliases: ["xi"],
    summary: "Initialize XPOW mining",
    loader: () => import("../banq-cli-cmd/xpow-init.ts"),
  },
  {
    name: "xpow-mine",
    aliases: ["xm"],
    summary: "Mine XPOW tokens",
    loader: () => import("../banq-cli-cmd/xpow-mine.ts"),
  },
  {
    name: "xpow-mint",
    aliases: ["xt"],
    summary: "Mint XPOW tokens",
    loader: () => import("../banq-cli-cmd/xpow-mint.ts"),
  },
  {
    name: "apow-claim",
    aliases: ["ac"],
    summary: "Claim APOW tokens for one NFT",
    loader: () => import("../banq-cli-cmd/apow-claim.ts"),
  },
  {
    name: "apow-claim-batch",
    aliases: ["acb"],
    summary: "Batch-claim APOW tokens",
    loader: () => import("../banq-cli-cmd/apow-claim-batch.ts"),
  },
  {
    name: "acma",
    aliases: [],
    summary: "Access Manager (ACMA) views",
    loader: () => import("../banq-cli-cmd/acma.ts"),
  },
  {
    name: "track-position",
    aliases: ["tp"],
    summary: "Track position balances",
    loader: () => import("../banq-cli-cmd/track-position.ts"),
  },
  {
    name: "cap-limit",
    aliases: ["cap", "cl"],
    summary: "Set or adjust cap limits",
    loader: () => import("../banq-cli-cmd/cap-limit.ts"),
  },
  {
    name: "holders",
    aliases: ["hl"],
    summary: "List position or wrapper holders",
    loader: () => import("../banq-cli-cmd/holders.ts"),
  },
];

const BY_TOKEN = new Map<string, CommandSpec>();
for (const spec of COMMAND_SPECS) {
  for (const token of [spec.name, ...spec.aliases]) {
    if (BY_TOKEN.has(token)) {
      throw new Error(`duplicate command token: ${token}`);
    }
    BY_TOKEN.set(token, spec);
  }
}

/** Resolve a canonical command name or alias to its spec. */
export function find_command(token: string): CommandSpec | undefined {
  return BY_TOKEN.get(token);
}

/** Flattened command tokens for listings/completion. */
export function command_tokens(
  options: { include_hidden?: boolean } = {},
): string[] {
  const include_hidden = options.include_hidden ?? false;
  return COMMAND_SPECS
    .filter((spec) => include_hidden || !spec.hidden)
    .flatMap((spec) => [spec.name, ...spec.aliases]);
}
