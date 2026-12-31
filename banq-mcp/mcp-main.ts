import process from "node:process";

import { StdioServerTransportImpl } from "./mcp-sdk.ts";

import { type Network, resolve_network } from "../cfg/network.ts";
import {
  apply_config_env,
  type EnvLike,
  load_runtime_config,
  type RuntimeConfig,
} from "../cfg/runtime.ts";
import pkg from "../package.json" with { type: "json" };
import { TOOL_NAMES } from "../banq-mcp-cmd/index.ts";
import { type McpArgs, parse } from "./mcp-args.ts";
import { CHAIN_ID, type McpContext, open_context } from "./mcp-context.ts";
import { event_contracts_from_config } from "../banq-idx/events/manifest.ts";
import { discover_holder_targets } from "../banq-idx/holders/discover.ts";
import help from "./mcp-help.ts";
import { log, log_error } from "./mcp-log.ts";
import { create_server } from "./mcp-server.ts";
import { get_bundled_skill, list_bundled_skills } from "./mcp-skills.ts";

export type McpBootstrap = {
  network: Network;
  runtime: RuntimeConfig;
};

export function resolve_mcp_bootstrap(
  opts: McpArgs,
  options: {
    local?: boolean;
    base_dir?: string;
    env?: EnvLike;
  } = {},
): McpBootstrap {
  const env = options.env ?? Deno.env;
  const network = resolve_network(opts, {
    env_name: "BANQ_MCP_NETWORK",
    get_env: (name) => env.get(name),
  });
  const runtime = load_runtime_config(network, {
    local: options.local ?? !Deno.build.standalone,
    base_dir: options.base_dir,
    run: opts.run,
    provider_urls: opts.rpc,
    env,
  });
  return { network, runtime };
}

/**
 * Apply resolved config to the MCP process environment without signer keys,
 * then pin the resolved run and provider ring.
 */
export function apply_mcp_env(
  runtime: RuntimeConfig,
  env: EnvLike = Deno.env,
): void {
  apply_config_env(env, runtime.values, {
    mode: "overwrite",
    include_accounts: false,
  });
  env.set("CONTRACT_RUN", runtime.run);
  env.set("PROVIDER_URL", runtime.urls.join(","));
}

/** True unless holders-index prewarm is explicitly disabled. */
export function holders_prewarm_enabled(env: EnvLike = Deno.env): boolean {
  const raw = env.get("BANQ_MCP_HOLDERS_PREWARM")?.trim().toLowerCase();
  return !(raw === "0" || raw === "false" || raw === "no" || raw === "off");
}

function has_server_options(opts: McpArgs): boolean {
  return opts.mainnet || opts.testnet || opts.network !== undefined ||
    opts.run !== undefined || opts.rpc.length > 0;
}

if (import.meta.main) {
  main(Deno.args);
}

function main(argv: string[]): void {
  let opts: McpArgs;
  try {
    opts = parse(argv);
  } catch (e) {
    log_error("invalid arguments", e);
    help();
    Deno.exit(2);
  }

  if (opts.help) {
    help();
    Deno.exit(0);
  }
  if (opts.version) {
    console.error(`banq-mcp v${pkg.version}`);
    Deno.exit(0);
  }
  if (opts.list_tools) {
    console.error(TOOL_NAMES.join("\n"));
    Deno.exit(0);
  }
  if (opts.list_skills && opts.print_skill !== undefined) {
    console.error(
      "banq-mcp: --list-skills cannot be combined with --print-skill",
    );
    Deno.exit(2);
  }
  const has_skill_flag = opts.list_skills || opts.print_skill !== undefined;
  if (has_skill_flag && has_server_options(opts)) {
    console.error(
      "banq-mcp: --list-skills and --print-skill cannot be combined with server options",
    );
    Deno.exit(2);
  }
  if (opts.list_skills) {
    console.error(
      list_bundled_skills()
        .map((skill) => `${skill.name}\t${skill.version}\t${skill.description}`)
        .join("\n"),
    );
    Deno.exit(0);
  }
  if (opts.print_skill !== undefined) {
    let content: string;
    try {
      const name = opts.print_skill === "" ? undefined : opts.print_skill;
      content = get_bundled_skill(name).content;
    } catch (e) {
      console.error(
        `banq-mcp: ${e instanceof Error ? e.message : String(e)}`,
      );
      Deno.exit(2);
    }
    Deno.stdout.writeSync(new TextEncoder().encode(content));
    Deno.exit(0);
  }

  let bootstrap;
  try {
    bootstrap = resolve_mcp_bootstrap(opts, {
      local: !Deno.build.standalone,
      base_dir: `${import.meta.dirname ?? "."}/..`,
    });
  } catch (e) {
    console.error(
      `banq-mcp: ${e instanceof Error ? e.message : String(e)}`,
    );
    Deno.exit(2);
  }
  const { network, runtime } = bootstrap;
  apply_mcp_env(runtime);

  const events = runtime.config.events;
  open_context({
    network,
    run: runtime.run,
    urls: runtime.urls,
    event_contracts: event_contracts_from_config(runtime.config),
    events_window_days: events?.window_days,
    events_max_blocks: events?.max_blocks,
    events_deadline_ms: events?.deadline_ms,
    events_request_timeout_ms: events?.request_timeout_ms,
    events_chunk_blocks: events?.chunk_blocks,
    events_chunk_blocks_max: events?.chunk_blocks_max,
  })
    .then(serve)
    .catch((e) => {
      log_error("cannot start server", e);
      Deno.exit(1);
    });
}

async function serve(ctx: McpContext): Promise<void> {
  const server = create_server(ctx);
  if (holders_prewarm_enabled()) {
    ctx.holders_index.start(() => discover_holder_targets(ctx));
  }
  const transport = new StdioServerTransportImpl();
  let closing = false;
  const shutdown = (reason: string, code = 0): void => {
    if (closing) return;
    closing = true;
    log(`shutdown: ${reason}`);
    try {
      ctx.destroy();
    } catch (e) {
      log_error("destroy", e);
    }
    Deno.exit(code);
  };
  transport.onclose = () => shutdown("stdin closed");
  // The SDK transport listens for data/error but not EOF; without this a
  // background timer/indexer would keep the process alive after stdin closes.
  process.stdin.once("end", () => shutdown("stdin end"));
  Deno.addSignalListener("SIGINT", () => shutdown("SIGINT"));
  Deno.addSignalListener("SIGTERM", () => shutdown("SIGTERM"));
  await server.connect(transport);
  log(`serving ${ctx.network} (chain ${CHAIN_ID[ctx.network]})`);
}
