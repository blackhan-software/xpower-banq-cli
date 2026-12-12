const OS: Record<string, string> = {
  linux: "linux",
  darwin: "macos",
  windows: "mswin",
};

/**
 * Build `banq-mcp` for the current platform. The binary serves both networks;
 * the base YAML configs are embedded at compile time.
 */
const status = await build({
  arch: Deno.build.arch,
  os: OS[Deno.build.os],
});
function build({ arch, os }: { arch: string; os: string }) {
  const task = `build-banq-mcp-${os}-${arch}`;
  const cmd = new Deno.Command(Deno.execPath(), {
    args: ["run", task],
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  const process = cmd.spawn();
  return process.status;
}
Deno.exit(status.code);
