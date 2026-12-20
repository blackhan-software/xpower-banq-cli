import { ArgumentError } from "../arg/types.ts";
import type { IdxArgs } from "./args.ts";
import { doctor } from "./doctor.ts";
import { status } from "./status.ts";
import type { IdxCommandResult, IdxContext } from "./types.ts";

export const COMMANDS = ["status", "doctor"] as const;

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
    default:
      throw new ArgumentError(`unknown command: ${command}`);
  }
}
