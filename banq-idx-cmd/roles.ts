import { ethers } from "ethers";

import { ArgumentError } from "../arg/types.ts";
import { pool_contract } from "../contract/read/contracts.ts";
import { ADDRESS_RX } from "../function/validation.ts";
import { load_cache, save_cache } from "../banq-idx/acma/acma-cache.ts";
import { scan_acma_cached } from "../banq-idx/acma/cache.ts";
import { reconstruct } from "../banq-idx/acma/acma-state.ts";
import type { AcmaCacheData } from "../banq-idx/acma/acma-types.ts";
import { addressOf as x } from "../function/address.ts";
import type { IdxArgs } from "./args.ts";
import type { IdxCommandResult, IdxContext } from "./types.ts";

export type IdxCacheRange = {
  from_block: number;
  to_block: number;
  events: number;
};

export type IdxRolesData = {
  chain_id: number;
  run: string;
  acma: string;
  pool: string | null;
  requested: {
    from_block: number | null;
    to_block: number;
  };
  cache_before: IdxCacheRange | null;
  cache_after: IdxCacheRange | null;
  events_count: number;
  role_count: number;
  target_count: number;
  roles: {
    id: string;
    label: string;
    tier: string;
    members: number;
  }[];
  targets: {
    address: string;
    closed: boolean;
    functions: number;
  }[];
};

function parse_address(value: string, name: string): string {
  if (!ADDRESS_RX.test(value)) {
    throw new ArgumentError(`invalid ${name} address: ${value}`);
  }
  try {
    return ethers.getAddress(value);
  } catch {
    throw new ArgumentError(`invalid ${name} address: ${value}`);
  }
}

async function resolve_acma(
  ctx: IdxContext,
  args: IdxArgs,
): Promise<{ address: string; pool: string | null }> {
  if (args.acma !== undefined) {
    return { address: parse_address(args.acma, "acma"), pool: null };
  }
  if (args.pool !== undefined) {
    const pool = args.pool.toUpperCase();
    const reg = await ctx.call(() => ctx.registry());
    const pool_address = reg.pools.get(pool);
    if (pool_address === undefined) {
      throw new ArgumentError(`unknown pool: ${args.pool}`);
    }
    const POOL = pool_contract(ctx.provider, ctx.run, pool_address);
    const authority = await ctx.call(() => POOL.authority() as Promise<string>);
    return {
      address: parse_address(String(authority), "acma"),
      pool,
    };
  }
  const reg = await ctx.call(() => ctx.registry());
  if (reg.acma === 0n) {
    throw new ArgumentError("roles: --pool or --acma is required");
  }
  return { address: x(reg.acma), pool: null };
}

function cache_range(data: AcmaCacheData | null): IdxCacheRange | null {
  if (data === null) return null;
  return {
    from_block: data.fromBlock,
    to_block: data.toBlock,
    events: data.events.length,
  };
}

function render_roles(data: IdxRolesData): string {
  const lines = [
    `acma: ${data.acma} (chain ${data.chain_id}, run ${data.run})`,
    `scan: blocks ${
      data.requested.from_block ?? "auto"
    }..${data.requested.to_block}, events ${data.events_count}`,
    `cache before: ${
      data.cache_before === null
        ? "none"
        : `${data.cache_before.from_block}..${data.cache_before.to_block} (${data.cache_before.events} events)`
    }`,
    `cache after: ${
      data.cache_after === null
        ? "none"
        : `${data.cache_after.from_block}..${data.cache_after.to_block} (${data.cache_after.events} events)`
    }`,
    `state: ${data.role_count} role(s), ${data.target_count} target(s)`,
  ];
  return lines.join("\n");
}

function validate_range(
  args: IdxArgs,
  to_block: number,
): void {
  for (
    const [name, value] of [
      ["to-block", to_block],
      ["from-block", args.from_block],
    ] as const
  ) {
    if (
      value !== undefined &&
      (typeof value !== "number" || !Number.isInteger(value) || value < 0)
    ) {
      throw new ArgumentError(`invalid ${name}: ${value}`);
    }
  }
  if (args.from_block !== undefined && args.from_block > to_block) {
    throw new ArgumentError("from-block must not be after to-block");
  }
  if (
    args.max_blocks !== undefined &&
    (typeof args.max_blocks !== "number" ||
      !Number.isInteger(args.max_blocks) || args.max_blocks <= 0)
  ) {
    throw new ArgumentError(`invalid max-blocks: ${args.max_blocks}`);
  }
}

export async function roles(
  ctx: IdxContext,
  args: IdxArgs,
): Promise<IdxCommandResult> {
  const target = await resolve_acma(ctx, args);
  const to_block = args.to_block ??
    await ctx.call(() => ctx.provider.getBlockNumber());
  validate_range(args, to_block);
  const store = {
    load: (chain_id: number, acma: string) =>
      load_cache(chain_id, acma, ctx.cache_root),
    save: (
      chain_id: number,
      acma: string,
      from_block: number,
      to_block: number,
      events: Parameters<typeof save_cache>[4],
    ) =>
      save_cache(chain_id, acma, from_block, to_block, events, ctx.cache_root),
  };
  const before = store.load(ctx.chain_id, target.address);
  const events = await scan_acma_cached({
    provider: ctx.provider,
    chain_id: ctx.chain_id,
    run: ctx.run,
    acma_address: target.address,
    to_block,
    max_blocks: args.max_blocks,
    no_cache: args.no_cache,
    from_block: args.from_block,
    store,
  });
  const after = store.load(ctx.chain_id, target.address);
  const state = reconstruct(events);
  const data: IdxRolesData = {
    chain_id: ctx.chain_id,
    run: ctx.run,
    acma: target.address,
    pool: target.pool,
    requested: {
      from_block: args.from_block ?? null,
      to_block,
    },
    cache_before: cache_range(before),
    cache_after: cache_range(after),
    events_count: events.length,
    role_count: state.roles.size,
    target_count: state.targets.size,
    roles: [...state.roles.values()].map((role) => ({
      id: role.id.toString(),
      label: role.label,
      tier: role.tier,
      members: role.members.size,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    targets: [...state.targets.values()].map((target) => ({
      address: x(target.address),
      closed: target.closed,
      functions: target.functions.size,
    })).sort((a, b) => a.address.localeCompare(b.address)),
  };
  return {
    data: data as unknown as Record<string, unknown>,
    text: render_roles(data),
  };
}
