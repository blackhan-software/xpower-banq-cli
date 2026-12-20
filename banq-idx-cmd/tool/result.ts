import type { ArgumentError } from "../../arg/types.ts";

export function redact_url(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return "<invalid-url>";
  }
}

export function message_of(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function arg_error_text(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function is_argument_error(e: unknown): e is ArgumentError {
  return e instanceof Error && e.name === "ArgumentError";
}
