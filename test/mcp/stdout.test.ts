// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "@std/assert";

import { fake_rpc } from "./rpc.ts";

const HOST_OS = { linux: "linux", darwin: "macos", windows: "mswin" } as const;
const HOST_ARCH = { x86_64: "x86_64", aarch64: "aarch64" } as const;

const BIN = find_binary();

/**
 * Only the artifact built for this host can be executed here. Release jobs
 * cross-compile (e.g. linux arm64 on an x64 runner), and a foreign-arch ELF
 * falls through to `/bin/sh` and exits 2 instead of running.
 */
function find_binary(): string | undefined {
  const os = HOST_OS[Deno.build.os as keyof typeof HOST_OS];
  const arch = HOST_ARCH[Deno.build.arch as keyof typeof HOST_ARCH];
  if (os === undefined || arch === undefined) return undefined;
  const ext = Deno.build.os === "windows" ? "exe" : "run";
  const path = `dist/banq-mcp.${arch}-${os}.${ext}`;
  try {
    return Deno.statSync(path).isFile ? path : undefined;
  } catch {
    return undefined;
  }
}

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "banq-mcp-test", version: "0.0.0" },
  },
};

Deno.test({
  name: "mcp stdout: --list-tools and --help stay off stdout",
  ignore: BIN === undefined,
  async fn() {
    const bin = BIN!;
    for (const flag of ["--list-tools", "--help"]) {
      const output = await new Deno.Command(bin, {
        args: [flag],
        stdout: "piped",
        stderr: "piped",
      }).output();
      assertEquals(output.code, 0, flag);
      assertEquals(new TextDecoder().decode(output.stdout), "", flag);
      assert(new TextDecoder().decode(output.stderr).length > 0, flag);
    }
  },
});

Deno.test({
  name: "mcp stdout: compiled binary embeds the bundled skill",
  ignore: BIN === undefined,
  async fn() {
    const bin = BIN!;
    const output = await new Deno.Command(bin, {
      args: ["--print-skill", "banq"],
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(output.code, 0);
    assertEquals(
      output.stdout,
      Deno.readFileSync("skills/banq/SKILL.md"),
    );
    assertEquals(new TextDecoder().decode(output.stderr), "");
  },
});

Deno.test({
  name: "mcp stdout: compiled binary emits pure JSON-RPC",
  ignore: BIN === undefined,
  async fn() {
    const bin = BIN!;
    const rpc = fake_rpc(43113);
    const child = new Deno.Command(bin, {
      args: ["--testnet", "--rpc", rpc.url],
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    try {
      const encoder = new TextEncoder();
      const writer = child.stdin.getWriter();
      for (
        const frame of [
          INITIALIZE,
          { jsonrpc: "2.0", method: "notifications/initialized" },
          { jsonrpc: "2.0", id: 2, method: "tools/list" },
        ]
      ) {
        await writer.write(encoder.encode(`${JSON.stringify(frame)}\n`));
      }
      const reader = child.stdout.pipeThrough(new TextDecoderStream())
        .getReader();
      const lines: string[] = [];
      let buffer = "";
      while (lines.length < 2) {
        const chunk = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error("timed out waiting for JSON-RPC")),
              15_000,
            )
          ),
        ]);
        if (chunk.done) break;
        buffer += chunk.value;
        let index = buffer.indexOf("\n");
        while (index >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line !== "") lines.push(line);
          index = buffer.indexOf("\n");
        }
      }
      assertEquals(lines.length, 2);
      await writer.close();
      const closed = performance.now();
      const status = await Promise.race([
        child.status,
        new Promise<never>((_, reject) =>
          setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error("binary did not exit after stdin closed"));
          }, 2_000)
        ),
      ]);
      const elapsed = performance.now() - closed;
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += chunk.value;
      }
      for (const line of buffer.split("\n")) {
        if (line.trim() !== "") lines.push(line.trim());
      }
      const frames = lines.map((line) => JSON.parse(line) as any);
      for (const frame of frames) {
        assertEquals(frame.jsonrpc, "2.0");
      }
      const initialized = frames.find((frame) => frame.id === 1);
      const listed = frames.find((frame) => frame.id === 2);
      assertEquals(initialized.result.serverInfo.name, "banq-mcp");
      assertEquals(listed.result.tools.length, 15);
      const names = listed.result.tools.map((tool: any) => tool.name);
      assert(names.includes("get_events"), "get_events missing");
      assert(names.includes("list_event_types"), "list_event_types missing");
      assert(names.includes("get_skill"), "get_skill missing");
      assertEquals(status.code, 0);
      assert(elapsed < 2_000, `exit took ${Math.round(elapsed)}ms`);
    } finally {
      await rpc.shutdown();
    }
  },
});
