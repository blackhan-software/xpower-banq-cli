/**
 * MCP diagnostics. stdout is reserved for JSON-RPC frames, so every log line
 * goes to stderr.
 */

export function log(message: string): void {
  console.error(`banq-mcp: ${message}`);
}

export function log_error(context: string, e: unknown): void {
  const message = e instanceof Error ? e.message : String(e);
  console.error(`banq-mcp: ${context}: ${message}`);
}
