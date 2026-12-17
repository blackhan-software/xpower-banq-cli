/**
 * Preflight check for the Deno compatibility patch applied by postinstall.py.
 *
 * Scans @ledgerhq/* package.json files under node_modules and fails with
 * actionable remediation instructions if any still expose an `"import"`
 * condition with extensionless ESM entries.
 */
export type ExportShape = Record<string, unknown>;

export function has_import_condition(pkg: Record<string, unknown>): boolean {
  const exports = pkg.exports;
  if (typeof exports !== "object" || exports === null) return false;
  const entries = [exports, ...Object.values(exports)];
  return entries.some((entry) =>
    typeof entry === "object" && entry !== null && "import" in entry
  );
}

export function check_ledger_packages(root: string): string[] {
  const unpatched: string[] = [];
  const ledgerDir = `${root}/node_modules/@ledgerhq`;
  let names: string[];
  try {
    names = [...Deno.readDirSync(ledgerDir)].filter((entry) =>
      entry.isDirectory
    ).map((entry) => entry.name);
  } catch {
    return unpatched;
  }
  for (const name of names) {
    const path = `${ledgerDir}/${name}/package.json`;
    try {
      const pkg = JSON.parse(Deno.readTextFileSync(path)) as Record<
        string,
        unknown
      >;
      if (has_import_condition(pkg)) unpatched.push(path);
    } catch {
      // Ignore packages without a readable package.json.
    }
  }
  return unpatched;
}

if (import.meta.main) {
  const root = Deno.args[0] ?? ".";
  const unpatched = check_ledger_packages(root);
  if (unpatched.length > 0) {
    console.error(
      [
        "Ledger compatibility check failed: unpatched @ledgerhq package(s):",
        ...unpatched.map((path) => `  - ${path}`),
        "Run: python3 npm/postinstall.py node_modules/@ledgerhq/*/package.json",
        "or reinstall via: npm install",
      ].join("\n"),
    );
    Deno.exit(1);
  }
  console.error("Ledger compatibility check passed.");
}
