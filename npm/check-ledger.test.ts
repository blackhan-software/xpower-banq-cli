import { assertEquals } from "@std/assert";
import { check_ledger_packages, has_import_condition } from "./check-ledger.ts";

Deno.test("ledger preflight: detects import condition", () => {
  assertEquals(
    has_import_condition({
      exports: {
        ".": { import: "./lib-es/index.js", default: "./lib/index.js" },
      },
    }),
    true,
  );
  assertEquals(
    has_import_condition({
      exports: { ".": { default: "./lib/index.js" } },
    }),
    false,
  );
  assertEquals(has_import_condition({}), false);
});

Deno.test("ledger preflight: scans package directory", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const pkgDir = `${dir}/node_modules/@ledgerhq/fake`;
    Deno.mkdirSync(pkgDir, { recursive: true });
    Deno.writeTextFileSync(
      `${pkgDir}/package.json`,
      JSON.stringify({
        name: "@ledgerhq/fake",
        exports: { ".": { import: "./esm.js", default: "./cjs.js" } },
      }),
    );
    const found = check_ledger_packages(dir);
    assertEquals(found, [`${pkgDir}/package.json`]);
    Deno.writeTextFileSync(
      `${pkgDir}/package.json`,
      JSON.stringify({
        name: "@ledgerhq/fake",
        exports: { ".": { default: "./cjs.js" } },
      }),
    );
    assertEquals(check_ledger_packages(dir), []);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});
