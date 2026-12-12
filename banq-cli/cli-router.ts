import { type Argument, ArgumentError } from "../arg/types.ts";
import type { Result } from "../banq-cli-cmd/types.ts";
import type { BanqArgs } from "./cli-args.ts";

import type { Command } from "./cli-types.ts";

type CommandFn = (args: BanqArgs) =>
  | Promise<[Argument[], Result[]]>
  | [Argument[], Result[]];

type LazyCommandFn = () => Promise<{
  command: CommandFn;
}>;

// deno-fmt-ignore
const COMMANDS = new Map<string, [Command, LazyCommandFn]>([
  ["pa",               ["pass",              () => import("../banq-cli-cmd/pass-arguments.ts")]],
  ["pass",             ["pass",              () => import("../banq-cli-cmd/pass-arguments.ts")]],
  ["su",               ["supply",            () => import("../banq-cli-cmd/supply-tokens.ts")]],
  ["supply",           ["supply",            () => import("../banq-cli-cmd/supply-tokens.ts")]],
  ["bo",               ["borrow",            () => import("../banq-cli-cmd/borrow-tokens.ts")]],
  ["borrow",           ["borrow",            () => import("../banq-cli-cmd/borrow-tokens.ts")]],
  ["se",               ["settle",            () => import("../banq-cli-cmd/settle-tokens.ts")]],
  ["settle",           ["settle",            () => import("../banq-cli-cmd/settle-tokens.ts")]],
  ["re",               ["redeem",            () => import("../banq-cli-cmd/redeem-tokens.ts")]],
  ["redeem",           ["redeem",            () => import("../banq-cli-cmd/redeem-tokens.ts")]],
  ["li",               ["liquidate",         () => import("../banq-cli-cmd/liquidate-user.ts")]],
  ["liquidate",        ["liquidate",         () => import("../banq-cli-cmd/liquidate-user.ts")]],
  ["rf",               ["refresh",           () => import("../banq-cli-cmd/refresh-oracle.ts")]],
  ["refresh",          ["refresh",           () => import("../banq-cli-cmd/refresh-oracle.ts")]],
  ["rt",               ["retwap",            () => import("../banq-cli-cmd/retwap-oracle.ts")]],
  ["retwap",           ["retwap",            () => import("../banq-cli-cmd/retwap-oracle.ts")]],
  ["ri",               ["reindex",           () => import("../banq-cli-cmd/reindex-tokens.ts")]],
  ["reindex",          ["reindex",           () => import("../banq-cli-cmd/reindex-tokens.ts")]],
  ["ho",               ["health-of",         () => import("../banq-cli-cmd/health-of-user.ts")]],
  ["health-of",        ["health-of",         () => import("../banq-cli-cmd/health-of-user.ts")]],
  ["ro",               ["rates-of",          () => import("../banq-cli-cmd/rates-of-token.ts")]],
  ["rates-of",         ["rates-of",          () => import("../banq-cli-cmd/rates-of-token.ts")]],
  ["xi",               ["xpow-init",         () => import("../banq-cli-cmd/xpow-init.ts")]],
  ["xpow-init",        ["xpow-init",         () => import("../banq-cli-cmd/xpow-init.ts")]],
  ["xm",               ["xpow-mine",         () => import("../banq-cli-cmd/xpow-mine.ts")]],
  ["xpow-mine",        ["xpow-mine",         () => import("../banq-cli-cmd/xpow-mine.ts")]],
  ["xt",               ["xpow-mint",         () => import("../banq-cli-cmd/xpow-mint.ts")]],
  ["xpow-mint",        ["xpow-mint",         () => import("../banq-cli-cmd/xpow-mint.ts")]],
  ["ac",               ["apow-claim",        () => import("../banq-cli-cmd/apow-claim.ts")]],
  ["apow-claim",       ["apow-claim",        () => import("../banq-cli-cmd/apow-claim.ts")]],
  ["acb",              ["apow-claim-batch",  () => import("../banq-cli-cmd/apow-claim-batch.ts")]],
  ["apow-claim-batch", ["apow-claim-batch",  () => import("../banq-cli-cmd/apow-claim-batch.ts")]],
  ["acma",             ["acma",              () => import("../banq-cli-cmd/acma.ts")]],
  ["tp",               ["track-position",    () => import("../banq-cli-cmd/track-position.ts")]],
  ["track-position",   ["track-position",    () => import("../banq-cli-cmd/track-position.ts")]],
  ["cl",               ["cap-limit",         () => import("../banq-cli-cmd/cap-limit.ts")]],
  ["cap",              ["cap-limit",         () => import("../banq-cli-cmd/cap-limit.ts")]],
  ["cap-limit",        ["cap-limit",         () => import("../banq-cli-cmd/cap-limit.ts")]],
]);

export function cli_next(args: BanqArgs): Promise<
  IteratorResult<[Command, Argument[], Result[]]>
> {
  return cli_banq(args).next();
}
export async function* cli_banq(args: BanqArgs): AsyncGenerator<
  [Command, Argument[], Result[]]
> {
  while (true) {
    const cmd = args.rest.shift();
    if (cmd === undefined) {
      return;
    }
    const entry = COMMANDS.get(cmd as string);
    if (!entry) {
      throw new ArgumentError(`unknown command: ${cmd}`);
    }
    const [name, loader] = entry;
    const { command: handler } = await loader();
    yield [name, ...await handler(args)];
  }
}
