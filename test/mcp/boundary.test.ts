import { assert, assertEquals } from "@std/assert";

/** Modules that must never be reachable from the MCP entry point. */
const FORBIDDEN = [
  "wallet/index.ts",
  "wallet/pk-wallet.ts",
  "wallet/hw-ledger-wallet.ts",
  "wallet/hw-ledger-signer.ts",
  "wallet/hw-ledger-types.ts",
  "function/json.ts",
  "etc/cli-spinner.ts",
  "banq-cli/cli-router.ts",
  "banq-cli/cli-args.ts",
  "banq-cli/cli-main.ts",
  "banq-cli/cli-help.ts",
  "banq-cli-cmd/tool/rates-plot.ts",
  "banq-cli-cmd/tool/asciichart.ts",
];

async function graph(entry: string): Promise<string[]> {
  const root = new URL("../../", import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["info", "--json", entry],
    cwd: root,
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(
    output.code,
    0,
    new TextDecoder().decode(output.stderr),
  );
  const info = JSON.parse(new TextDecoder().decode(output.stdout)) as {
    modules: { specifier: string }[];
  };
  return info.modules.map((module) => module.specifier);
}

Deno.test("mcp boundary: import graph contains no signer or CLI surface", async () => {
  const specifiers = await graph("banq-mcp/mcp-main.ts");

  for (const forbidden of FORBIDDEN) {
    assert(
      !specifiers.some((specifier) => specifier.endsWith(`/${forbidden}`)),
      `forbidden module in MCP graph: ${forbidden}`,
    );
  }
  assert(
    !specifiers.some((specifier) => specifier.includes("/banq-cli/")),
    "CLI surface module in MCP graph",
  );
  assert(
    !specifiers.some((specifier) => specifier.includes("/banq-cli-cmd/")),
    "CLI command module in MCP graph",
  );

  const wallets = specifiers.filter((specifier) =>
    specifier.includes("/wallet/")
  );
  assertEquals(wallets, []);

  assert(
    specifiers.some((specifier) => specifier.endsWith("/function/provider.ts")),
    "provider factory is missing from the MCP graph",
  );
});

async function ts_files(dir: string): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory) {
      out.push(...await ts_files(path));
    } else if (entry.isFile && entry.name.endsWith(".ts")) {
      out.push(path);
    }
  }
  return out;
}

function import_specifiers(source: string): string[] {
  const out: string[] = [];
  const re = /(?:from\s+|import\s*\()\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(re)) out.push(match[1]);
  return out;
}

Deno.test("shared boundary: contract/ is signer-free and CLI/MCP-independent", async () => {
  for (const path of await ts_files("contract")) {
    const source = await Deno.readTextFile(path);
    for (const specifier of import_specifiers(source)) {
      for (
        const forbidden of [
          "banq-cli-cmd/",
          "banq-cli/",
          "banq-mcp-cmd/",
          "banq-mcp/",
          "banq-idx/",
          "wallet/",
          "function/json.ts",
        ]
      ) {
        assert(
          !specifier.includes(forbidden),
          `${path} imports forbidden surface: ${specifier}`,
        );
      }
    }
  }
});

Deno.test("shared boundary: function/ does not depend on contract/", async () => {
  for (const path of await ts_files("function")) {
    const source = await Deno.readTextFile(path);
    for (const specifier of import_specifiers(source)) {
      assert(
        !specifier.includes("../contract/") &&
          !specifier.includes("/contract/"),
        `${path} imports contract layer: ${specifier}`,
      );
      assert(
        !specifier.includes("../banq-idx/") &&
          !specifier.includes("/banq-idx/"),
        `${path} imports index layer: ${specifier}`,
      );
    }
  }
});

Deno.test("shared boundary: indexing implementations live under banq-idx", async () => {
  const mcpGraph = await graph("banq-mcp/mcp-main.ts");
  for (
    const required of [
      "/banq-idx/events/source.ts",
      "/banq-idx/events/cursor.ts",
      "/banq-idx/events/scan.ts",
      "/banq-idx/holders/routescan.ts",
      "/banq-idx/acma/roles-index.ts",
      "/banq-idx/holders/holders-index.ts",
    ]
  ) {
    assert(
      mcpGraph.some((specifier) => specifier.endsWith(required)),
      `indexing module missing from MCP graph: ${required}`,
    );
  }
  for (
    const dir of [
      "banq-cli",
      "banq-cli-cmd",
      "banq-mcp",
      "banq-mcp-cmd",
      "contract",
    ]
  ) {
    for (const path of await ts_files(dir)) {
      const source = await Deno.readTextFile(path);
      for (const specifier of import_specifiers(source)) {
        for (
          const legacy of [
            "mcp-events.ts",
            "mcp-event-cursor.ts",
            "mcp-routescan.ts",
            "/contract/scan/",
            "/contract/events/event-scan",
            "/contract/acma/",
          ]
        ) {
          assert(
            !specifier.endsWith(legacy) && !specifier.includes(legacy),
            `${path} imports legacy indexing path: ${specifier}`,
          );
        }
      }
      assert(
        !/\bclass\s+(?:EventSource|RoutescanHolderList|HolderIndex|RoleIndex|ChunkTuner)\b/
          .test(source),
        `${path} defines an indexing implementation outside banq-idx`,
      );
    }
  }
});

Deno.test("shared boundary: banq-idx/ is signer-free and CLI/MCP-independent", async () => {
  for (const path of await ts_files("banq-idx")) {
    const is_entry = path.endsWith("banq-idx/idx-main.ts");
    const source = await Deno.readTextFile(path);
    if (!is_entry) {
      assert(
        !/\bconsole\.log\s*\(/.test(source),
        `${path} writes to stdout`,
      );
    }
    for (const specifier of import_specifiers(source)) {
      for (
        const forbidden of [
          "banq-cli-cmd/",
          "banq-cli/",
          "banq-mcp-cmd/",
          "banq-mcp/",
          "wallet/",
          "function/json.ts",
          "etc/cli-spinner.ts",
          "@modelcontextprotocol",
        ]
      ) {
        assert(
          !specifier.includes(forbidden),
          `${path} imports forbidden surface: ${specifier}`,
        );
      }
      if (!is_entry) {
        assert(
          !specifier.includes("banq-idx-cmd/"),
          `${path} imports command surface: ${specifier}`,
        );
      }
    }
  }
});

Deno.test("shared boundary: banq-idx-cmd/ is a signer-free CLI surface", async () => {
  for (const path of await ts_files("banq-idx-cmd")) {
    const source = await Deno.readTextFile(path);
    assert(
      !/\bconsole\.log\s*\(/.test(source),
      `${path} writes to stdout instead of returning a result`,
    );
    for (const specifier of import_specifiers(source)) {
      for (
        const forbidden of [
          "banq-cli-cmd/",
          "banq-cli/",
          "banq-mcp-cmd/",
          "banq-mcp/",
          "wallet/",
          "function/json.ts",
          "etc/cli-spinner.ts",
          "@modelcontextprotocol",
        ]
      ) {
        assert(
          !specifier.includes(forbidden),
          `${path} imports forbidden surface: ${specifier}`,
        );
      }
    }
  }
  for (
    const dir of [
      "banq-cli",
      "banq-cli-cmd",
      "banq-mcp",
      "banq-mcp-cmd",
      "contract",
    ]
  ) {
    for (const path of await ts_files(dir)) {
      const source = await Deno.readTextFile(path);
      for (const specifier of import_specifiers(source)) {
        assert(
          !specifier.includes("banq-idx-cmd/"),
          `${path} imports idx command surface: ${specifier}`,
        );
      }
    }
  }
});

Deno.test("idx boundary: import graph contains no signer or CLI/MCP surface", async () => {
  const specifiers = await graph("banq-idx/idx-main.ts");
  assert(
    specifiers.some((specifier) => specifier.endsWith("/banq-idx/idx-main.ts")),
    "idx entry missing from its own graph",
  );
  for (const forbidden of FORBIDDEN) {
    assert(
      !specifiers.some((specifier) => specifier.endsWith(`/${forbidden}`)),
      `forbidden module in idx graph: ${forbidden}`,
    );
  }
  assert(
    !specifiers.some((specifier) => specifier.includes("/banq-cli/")),
    "CLI surface module in idx graph",
  );
  assert(
    !specifiers.some((specifier) => specifier.includes("/banq-cli-cmd/")),
    "CLI command module in idx graph",
  );
  assert(
    !specifiers.some((specifier) => specifier.includes("/banq-mcp/")),
    "MCP surface module in idx graph",
  );
  assert(
    !specifiers.some((specifier) => specifier.includes("/banq-mcp-cmd/")),
    "MCP command module in idx graph",
  );
  assert(
    !specifiers.some((specifier) => specifier.includes("/wallet/")),
    "wallet module in idx graph",
  );
});

Deno.test("mcp boundary: prompt modules stay pure and tools leave envelopes to the boundary", async () => {
  for (const path of await ts_files("banq-mcp-cmd/prompts")) {
    if (path.endsWith(".test.ts")) continue;
    const source = await Deno.readTextFile(path);
    const specifiers = import_specifiers(source);
    if (path.endsWith("/summary.ts")) {
      assertEquals(specifiers, [], `${path} must stay dependency-free`);
    }
    for (const specifier of specifiers) {
      assert(
        !specifier.includes("/get-") && !specifier.includes("/list-") &&
          !specifier.includes("/tool/"),
        `${path} imports tool logic: ${specifier}`,
      );
    }
  }
  for (const path of await ts_files("banq-mcp-cmd")) {
    const match = path.match(/\/banq-mcp-cmd\/(?:get|list)-[^/]+\.ts$/);
    if (match === null || path.endsWith(".test.ts")) continue;
    const source = await Deno.readTextFile(path);
    assert(
      !/\bToolOutput\b/.test(source),
      `${path} constructs ToolOutput instead of returning data`,
    );
    assert(
      !/\brespond\s*\(/.test(source),
      `${path} calls respond instead of using ToolDef`,
    );
  }
});

Deno.test("mcp boundary: CLI graph contains no MCP surface or SDK", async () => {
  const specifiers = await graph("banq-cli/cli-main.ts");
  assert(
    !specifiers.some((specifier) => specifier.includes("/banq-mcp")),
    "MCP surface module in CLI graph",
  );
  assert(
    !specifiers.some((specifier) =>
      specifier.includes("@modelcontextprotocol")
    ),
    "MCP SDK in CLI graph",
  );
});

Deno.test("idx boundary: CLI/idx build tasks grant write, MCP stays read-only", async () => {
  const deno = JSON.parse(await Deno.readTextFile("deno.json")) as {
    tasks: Record<string, string>;
  };
  const compile = Object.entries(deno.tasks).filter(([name, command]) =>
    name.startsWith("build-banq-") && command.includes("deno compile")
  );
  assert(compile.length >= 15, "expected compile tasks for all binaries");
  let idxTasks = 0;
  let cliTasks = 0;
  for (const [name, command] of compile) {
    if (name.startsWith("build-banq-idx-")) {
      idxTasks++;
      assert(
        command.includes("--allow-write"),
        `${name} must grant write permission`,
      );
      assert(
        command.includes("banq-idx/idx-main.ts"),
        `${name} must build the idx entry point`,
      );
      assert(
        !command.includes("--allow-ffi") && !command.includes("--allow-sys"),
        `${name} should not grant ffi/sys`,
      );
    } else if (name.startsWith("build-banq-cli-")) {
      cliTasks++;
      assert(
        command.includes("--allow-write"),
        `${name} must grant write permission for the ACMA cache`,
      );
      assert(
        command.includes("banq-cli/cli-main.ts"),
        `${name} must build the CLI entry point`,
      );
    } else {
      assert(
        !command.includes("--allow-write"),
        `${name} must not grant write permission`,
      );
    }
  }
  assertEquals(idxTasks, 5);
  assertEquals(cliTasks, 5);
});
