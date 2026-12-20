import { error_reason } from "../../banq-mcp/mcp-errors.ts";
import { display_error } from "../prompts/errors.ts";
import { sanitize } from "./amounts.ts";

/**
 * Normalize an error caught during a read into the reason/error pair carried
 * by tool payloads. The message is bounded and control-stripped like on-chain
 * strings.
 */
export function error_parts(e: unknown): { reason: string; error: string } {
  return {
    reason: error_reason(e),
    error: sanitize(display_error(e), 256),
  };
}
