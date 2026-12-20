import type { CallToolResult } from "../../banq-mcp/mcp-sdk.ts";
import { Decimal } from "decimal.js";
import { z } from "zod";

import { is_event_type } from "../../contract/events/event-catalogue.ts";
import { RUN_VERSIONS } from "../../contract/version.ts";
import {
  ADDRESS_RX,
  ORACLE_NAME_RX,
  POOL_NAME_RX,
} from "../../function/validation.ts";
import {
  clip_message,
  error_message,
  error_reason,
} from "../../banq-mcp/mcp-errors.ts";
import { render_tool_error, ToolError } from "../prompts/errors.ts";

/** A tool's machine result plus a human summary. */
export type ToolOutput = {
  text: string;
  structured: Record<string, unknown>;
};

/** Checksummed EVM address. */
export const ADDRESS = z.string().regex(
  ADDRESS_RX,
  "expected a 0x-prefixed 20-byte address",
);

/** Pool name (`P000`…`P006`); case-insensitive. */
export const POOL = z.string().regex(
  POOL_NAME_RX,
  "expected a pool name such as P000",
);

/** Token symbol (`APOW`, `XPOW`, …) or 0x-prefixed 20-byte address. */
export const TOKEN = z.string().min(1).max(42).refine(
  (value) => ADDRESS_RX.test(value) || value.length <= 32,
  "expected a token symbol (1-32 chars) or a 0x-prefixed 20-byte address",
);

/** Oracle name (`T000`…`T006`); case-insensitive. */
export const ORACLE = z.string().regex(
  ORACLE_NAME_RX,
  "expected an oracle name such as T000",
);

/** Decimal amount (`1`, `1.5`, …); converted to raw units by the tool. */
export const AMOUNT = z.string().regex(
  /^\d+(\.\d+)?$/,
  "expected a non-negative decimal amount",
);

/** Contract run; defaults to the configured run. */
export const RUN = z.enum(RUN_VERSIONS);

/** RFC 3339 timestamp with an explicit timezone. */
export const TIMESTAMP = z.string().regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/,
  "expected an RFC 3339 timestamp with a timezone",
);

/** Non-negative integer block bound. */
export const BLOCK_BOUND = z.number().int().min(0);

/** Event ordering. */
export const ORDER = z.enum(["asc", "desc"]);

/** Known historical event type. */
export const EVENT_TYPE = z.string().refine(
  is_event_type,
  "unknown event type (call list_event_types for valid names)",
);

/**
 * Recursively convert bigints and Decimals to strings so the SDK can serialize
 * the result as JSON.
 */
export function to_json(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Decimal) return value.toString();
  if (Array.isArray(value)) return value.map(to_json);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = to_json(item);
    }
    return out;
  }
  return value;
}

/**
 * @returns a successful tool envelope
 */
export function ok({ text, structured }: ToolOutput): CallToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: to_json(structured) as Record<string, unknown>,
    isError: false,
  };
}

/**
 * @returns a failed tool envelope with a stable `reason`
 */
export function fail(reason: string, message: string): CallToolResult {
  return {
    content: [{ type: "text", text: message }],
    structuredContent: { reason, message },
    isError: true,
  };
}

/**
 * Run a tool and turn any thrown error into a failed envelope.
 */
export async function respond(
  fn: () => Promise<ToolOutput>,
): Promise<CallToolResult> {
  try {
    return ok(await fn());
  } catch (e) {
    const message = e instanceof ToolError
      ? clip_message(render_tool_error(e))
      : error_message(e);
    return fail(error_reason(e), message);
  }
}
