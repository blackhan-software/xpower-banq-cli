const OS: Record<string, string> = {
  linux: "linux",
  darwin: "macos",
  windows: "mswin",
};

export async function build_current(
  target: "banq-cli" | "banq-mcp" | "banq-idx",
): Promise<number> {
  const os = OS[Deno.build.os];
  const task = `build-${target}-${os}-${Deno.build.arch}`;
  const cmd = new Deno.Command(Deno.execPath(), {
    args: ["run", task],
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  const process = cmd.spawn();
  const status = await process.status;
  return status.code;
}
