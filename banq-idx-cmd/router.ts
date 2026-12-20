import { ArgumentError } from "../arg/types.ts";
import type { IdxArgs } from "./args.ts";
import { doctor } from "./doctor.ts";
import { events } from "./events.ts";
import { holders } from "./holders.ts";
import { roles } from "./roles.ts";
import { status } from "./status.ts";
import type { IdxCommandResult, IdxContext } from "./types.ts";

export const COMMANDS = [
  "status",
  "doctor",
  "roles",
  "holders",
  "events",
] as const;

export type IdxCommandName = (typeof COMMANDS)[number];

export async function run_command(
  command: string,
  ctx: IdxContext,
  args: IdxArgs,
): Promise<IdxCommandResult> {
  switch (command) {
    case "status":
      return await status(ctx, args);
    case "doctor":
      return await doctor(ctx, args);
    case "roles":
      return await roles(ctx, args);
    case "holders":
      return await holders(ctx, args);
    case "events":
      return await events(ctx, args);
    default:
      throw new ArgumentError(`unknown command: ${command}`);
  }
}
