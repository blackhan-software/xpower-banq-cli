import { ArgumentError } from "./types.ts";

export function opt_provider_urls(
  args?: Partial<{ provider_url: string }>,
): string[] {
  return resolveProviderUrls(
    args?.provider_url,
    [],
    Deno.env.get("PROVIDER_URL"),
  );
}

/**
 * Resolve the provider ring from an explicit override and/or fallback list.
 *
 * An explicit override always replaces the entire fallback ring; repeatable
 * flags should be joined with commas before calling (or passed as an array).
 */
export function resolveProviderUrls(
  override: string | string[] | undefined,
  defaults: string[],
  fallback?: string,
): string[] {
  if (Array.isArray(override)) {
    const joined = override.map((value) => value.trim()).filter(Boolean).join(
      ",",
    );
    if (joined) return parseProviderUrls(joined);
  } else if (override !== undefined) {
    if (!override.trim()) {
      throw new ArgumentError("missing PROVIDER_URL");
    }
    return parseProviderUrls(override);
  }
  const raw = fallback ?? defaults.join(",");
  if (!raw) {
    throw new ArgumentError("missing PROVIDER_URL");
  }
  return parseProviderUrls(raw);
}

export function parseProviderUrls(raw: string): string[] {
  const urls = raw.split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => {
      if (!URL.canParse(s)) {
        throw new ArgumentError(`invalid provider-url: ${s}`);
      }
      return new URL(s).toString();
    });
  if (urls.length === 0) {
    throw new ArgumentError("no valid provider URLs");
  }
  return urls;
}
