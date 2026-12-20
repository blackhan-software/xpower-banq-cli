/**
 * Strip control characters and bound display text length.
 */
export function sanitize(text: unknown, max = 64): string {
  const value = typeof text === "string" ? text : String(text);
  // deno-lint-ignore no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}
