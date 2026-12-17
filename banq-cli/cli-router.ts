import { type Argument, ArgumentError } from "../arg/types.ts";
import type { Result } from "../banq-cli-cmd/types.ts";
import type { BanqArgs } from "./cli-args.ts";

import type { Command } from "./cli-types.ts";
import {
  COMMAND_SPECS,
  type CommandFn,
  type LazyCommandFn,
} from "./cli-command-specs.ts";

export type { CommandFn, LazyCommandFn };

// deno-fmt-ignore
const COMMANDS = new Map<string, [Command, LazyCommandFn]>(
  COMMAND_SPECS.flatMap((spec) =>
    [spec.name, ...spec.aliases].map((token) =>
      [token, [spec.name, spec.loader]] as [string, [Command, LazyCommandFn]]
    )
  ),
);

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

export { command_tokens, find_command } from "./cli-command-specs.ts";
export type { CommandSpec } from "./cli-command-specs.ts";
