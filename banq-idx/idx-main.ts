import pkg from "../package.json" with { type: "json" };
import { type IdxArgs, parse } from "../banq-idx-cmd/args.ts";
import {
  apply_idx_env,
  open_idx_context,
  resolve_idx_bootstrap,
} from "../banq-idx-cmd/context.ts";
import help from "../banq-idx-cmd/help.ts";
import { COMMANDS, run_command } from "../banq-idx-cmd/router.ts";
import { describe_index_error } from "./engine/error.ts";

/** Run the banq-idx CLI and return its process exit code. */
export async function main(argv: string[]): Promise<number> {
  let opts: IdxArgs;
  try {
    opts = parse(argv);
  } catch (e) {
    console.error(
      `banq-idx: ${e instanceof Error ? e.message : String(e)}`,
    );
    console.error(help());
    return 2;
  }

  if (opts.version) {
    console.log(`banq-idx v${pkg.version}`);
    return 0;
  }
  if (opts.list_commands) {
    console.log(COMMANDS.join(" "));
    return 0;
  }
  if (opts.help || opts.command === undefined) {
    console.log(help());
    return 0;
  }
  if (!(COMMANDS as readonly string[]).includes(opts.command)) {
    console.error(`banq-idx: unknown command: ${opts.command}`);
    console.error(help());
    return 2;
  }

  let bootstrap;
  try {
    bootstrap = resolve_idx_bootstrap(opts, {
      local: !Deno.build.standalone,
      base_dir: `${import.meta.dirname ?? "."}/..`,
    });
  } catch (e) {
    console.error(
      `banq-idx: ${e instanceof Error ? e.message : String(e)}`,
    );
    return 2;
  }
  const { network, runtime } = bootstrap;
  apply_idx_env(runtime);

  let ctx;
  try {
    ctx = await open_idx_context({
      network,
      run: runtime.run,
      urls: runtime.urls,
      config: runtime.config,
      timeout_ms: opts.timeout,
    });
  } catch (e) {
    const failure = describe_index_error(e);
    console.error(`banq-idx: ${failure.reason}: ${failure.message}`);
    return 1;
  }

  try {
    const result = await run_command(opts.command, ctx, opts);
    if (opts.json) {
      console.log(JSON.stringify(result.data));
    } else {
      console.log(result.text);
    }
    return result.exit_code ?? 0;
  } catch (e) {
    const failure = describe_index_error(e);
    console.error(`banq-idx: ${failure.reason}: ${failure.message}`);
    return 1;
  } finally {
    ctx.destroy();
  }
}

if (import.meta.main) {
  main(Deno.args).then(
    (code) => {
      Deno.exitCode = code;
    },
    (e) => {
      console.error(
        `banq-idx: ${e instanceof Error ? e.message : String(e)}`,
      );
      Deno.exitCode = 1;
    },
  );
}
