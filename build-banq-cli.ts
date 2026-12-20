import { build_current } from "./build-current.ts";

/**
 * Build `banq` for the current platform. The binary serves both networks;
 * the base YAML configs are embedded at compile time.
 */
Deno.exit(await build_current("banq-cli"));
