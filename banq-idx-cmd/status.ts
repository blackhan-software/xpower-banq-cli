import { list_acma_cache } from "../banq-idx/acma/acma-cache.ts";
import { describe_index_error } from "../banq-idx/engine/error.ts";
import type { IdxArgs } from "./args.ts";
import type { IdxCommandResult, IdxContext } from "./types.ts";
import { redact_url } from "./tool/result.ts";

export type IdxProviderStatus = {
  ok: boolean;
  chain_id: number | null;
  head_block: number | null;
  urls: string[];
  error: { reason: string; message: string } | null;
};

export type IdxStatusData = {
  network: string;
  chain_id: number;
  run: string;
  state_scope: "disk-cache-and-rpc";
  provider: IdxProviderStatus;
  cache: {
    dir: string;
    entries: ReturnType<typeof list_acma_cache>;
    valid: number;
    invalid: number;
  };
};

async function provider_status(ctx: IdxContext): Promise<IdxProviderStatus> {
  try {
    return await ctx.call(async () => {
      const network = await ctx.provider.getNetwork();
      const head = await ctx.provider.getBlockNumber();
      return {
        ok: true,
        chain_id: Number(network.chainId),
        head_block: head,
        urls: ctx.provider_urls.map(redact_url),
        error: null,
      };
    });
  } catch (e) {
    const failure = describe_index_error(e);
    return {
      ok: false,
      chain_id: null,
      head_block: null,
      urls: ctx.provider_urls.map(redact_url),
      error: failure,
    };
  }
}

export function status_data(
  ctx: IdxContext,
  provider: IdxProviderStatus,
  _args: IdxArgs,
): IdxStatusData {
  const entries = list_acma_cache(ctx.cache_root, ctx.chain_id);
  const valid = entries.filter((entry) => entry.valid).length;
  return {
    network: ctx.network,
    chain_id: ctx.chain_id,
    run: ctx.run,
    state_scope: "disk-cache-and-rpc",
    provider,
    cache: {
      dir: ctx.cache_root,
      entries,
      valid,
      invalid: entries.length - valid,
    },
  };
}

export function render_status(data: IdxStatusData): string {
  const provider = data.provider.ok
    ? `ok head=${data.provider.head_block} (chain ${data.provider.chain_id})`
    : `error ${data.provider.error?.reason ?? "unknown"}: ${
      data.provider.error?.message ?? "provider unavailable"
    }`;
  const lines = [
    `network: ${data.network} (chain ${data.chain_id}) run=${data.run}`,
    `provider: ${provider}`,
    `provider urls: ${data.provider.urls.join(", ")}`,
    `state scope: ${data.state_scope} (live in-memory process indexes are not visible)`,
    `cache: ${data.cache.dir} (${data.cache.valid} valid, ${data.cache.invalid} invalid)`,
  ];
  for (const entry of data.cache.entries) {
    if (entry.valid) {
      lines.push(
        `  - ${entry.file}: blocks ${entry.from_block}..${entry.to_block}, events ${entry.events}, ${entry.size_bytes} bytes`,
      );
    } else {
      lines.push(
        `  - ${entry.file}: INVALID (${entry.error ?? "unknown error"})`,
      );
    }
  }
  if (data.cache.entries.length === 0) {
    lines.push("  (no ACMA cache files for this chain)");
  }
  return lines.join("\n");
}

export async function status(
  ctx: IdxContext,
  args: IdxArgs,
): Promise<IdxCommandResult> {
  const provider = await provider_status(ctx);
  const data = status_data(ctx, provider, args) as unknown as Record<
    string,
    unknown
  >;
  return {
    data,
    text: render_status(data as unknown as IdxStatusData),
  };
}
