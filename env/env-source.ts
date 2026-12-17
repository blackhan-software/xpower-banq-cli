/**
 * Minimal environment view for address/discovery lookups.
 *
 * Defaults to the process environment, but callers (and tests) can supply an
 * explicit snapshot instead of mutating `Deno.env`.
 */
export type EnvSource = {
  get(key: string): string | undefined;
  entries(): Record<string, string>;
};

/** Process-environment-backed source (production default). */
export const process_env: EnvSource = {
  get: (key) => Deno.env.get(key),
  entries: () => Deno.env.toObject(),
};

/** Build an EnvSource from a plain record. */
export function env_from_record(
  record: Record<string, string | undefined>,
): EnvSource {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) values[key] = value;
  }
  return {
    get: (key) => values[key],
    entries: () => ({ ...values }),
  };
}

/** Deterministic compact signature of an environment snapshot. */
export function env_signature(env: EnvSource): string {
  const text = Object.entries(env.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  }
  return (hash >>> 0).toString(36);
}
