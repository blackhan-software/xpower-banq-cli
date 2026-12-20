/**
 * Sync `deno.json`'s version with `package.json`.
 *
 * Runs from the npm `version` lifecycle so `npm version major|minor|patch`
 * keeps both manifests in agreement.
 */
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function sync_version(root: string): {
  version: string;
  changed: boolean;
} {
  const pkgPath = `${root}/package.json`;
  const denoPath = `${root}/deno.json`;

  const pkg = JSON.parse(Deno.readTextFileSync(pkgPath)) as {
    version?: unknown;
  };
  if (typeof pkg.version !== "string" || !SEMVER.test(pkg.version)) {
    throw new Error(`package.json has an invalid version: ${pkg.version}`);
  }
  const version = pkg.version;

  const denoText = Deno.readTextFileSync(denoPath);
  const pattern = /^([ \t]*"version"[ \t]*:[ \t]*")[^"]*(")/gm;
  const matches = [...denoText.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(
      `deno.json must contain exactly one "version" field (found ${matches.length})`,
    );
  }

  const updated = denoText.replace(pattern, `$1${version}$2`);
  const parsed = JSON.parse(updated) as { version?: unknown };
  if (parsed.version !== version) {
    throw new Error(`failed to update deno.json version to ${version}`);
  }

  const changed = updated !== denoText;
  if (changed) Deno.writeTextFileSync(denoPath, updated);
  return { version, changed };
}

if (import.meta.main) {
  const root = Deno.args[0] ?? ".";
  const { version, changed } = sync_version(root);
  console.error(
    changed
      ? `Synced deno.json version to ${version}.`
      : `deno.json version already at ${version}.`,
  );
}
