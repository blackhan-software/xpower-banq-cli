import { assertEquals, assertThrows } from "@std/assert";
import { sync_version } from "./sync-version.ts";

function with_fixture(
  pkg: Record<string, unknown>,
  denoJson: string,
  fn: (root: string) => void,
) {
  const root = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(
      `${root}/package.json`,
      JSON.stringify(pkg, null, 2),
    );
    Deno.writeTextFileSync(`${root}/deno.json`, denoJson);
    fn(root);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
}

Deno.test("sync_version: updates deno.json while preserving formatting", () => {
  const denoJson = `{
  "name": "@example/pkg",
  "fmt": {
    "exclude": ["**/*.md"]
  },
  "version": "1.1.3"
}
`;
  with_fixture({ name: "pkg", version: "1.2.0" }, denoJson, (root) => {
    const result = sync_version(root);
    assertEquals(result, { version: "1.2.0", changed: true });
    assertEquals(
      Deno.readTextFileSync(`${root}/deno.json`),
      denoJson.replace('"1.1.3"', '"1.2.0"'),
    );
  });
});

Deno.test("sync_version: is a no-op when versions already match", () => {
  const denoJson = `{
  "version": "1.2.0"
}
`;
  with_fixture({ version: "1.2.0" }, denoJson, (root) => {
    const result = sync_version(root);
    assertEquals(result, { version: "1.2.0", changed: false });
    assertEquals(Deno.readTextFileSync(`${root}/deno.json`), denoJson);
  });
});

Deno.test("sync_version: rejects missing deno.json version", () => {
  with_fixture({ version: "1.2.0" }, `{\n  "name": "pkg"\n}\n`, (root) => {
    assertThrows(() => sync_version(root), Error, "exactly one");
  });
});
