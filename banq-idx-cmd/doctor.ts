import { ethers } from "ethers";

import { list_acma_cache } from "../banq-idx/acma/acma-cache.ts";
import { describe_index_error } from "../banq-idx/engine/error.ts";
import type { IdxArgs } from "./args.ts";
import { IDX_CHAIN_ID } from "./context.ts";
import type { IdxCommandResult, IdxContext } from "./types.ts";
import { message_of } from "./tool/result.ts";

export type DoctorCheckStatus = "ok" | "warn" | "fail";

export type DoctorCheck = {
  name: string;
  status: DoctorCheckStatus;
  message: string;
  details?: Record<string, unknown>;
};

export type DoctorData = {
  ok: boolean;
  network: string;
  chain_id: number;
  run: string;
  checks: DoctorCheck[];
};

function check_error(e: unknown): { reason: string; message: string } {
  return describe_index_error(e);
}

function config_check(ctx: IdxContext): DoctorCheck {
  const expected = IDX_CHAIN_ID[ctx.network];
  if (ctx.chain_id !== expected) {
    return {
      name: "config",
      status: "fail",
      message:
        `chain id ${ctx.chain_id} does not match ${ctx.network} (${expected})`,
    };
  }
  return {
    name: "config",
    status: "ok",
    message: `network=${ctx.network}, run=${ctx.run}, chain=${ctx.chain_id}`,
    details: { network: ctx.network, run: ctx.run, chain_id: ctx.chain_id },
  };
}

async function provider_check(ctx: IdxContext): Promise<DoctorCheck> {
  try {
    const result = await ctx.call(async () => {
      const network = await ctx.provider.getNetwork();
      const head = await ctx.provider.getBlockNumber();
      return { chain_id: Number(network.chainId), head_block: head };
    });
    if (result.chain_id !== ctx.chain_id) {
      return {
        name: "provider",
        status: "fail",
        message:
          `RPC serves chain ${result.chain_id}, expected ${ctx.chain_id} (${ctx.network})`,
        details: result,
      };
    }
    return {
      name: "provider",
      status: "ok",
      message: `chain ${result.chain_id}, head block ${result.head_block}`,
      details: result,
    };
  } catch (e) {
    const failure = check_error(e);
    return {
      name: "provider",
      status: "fail",
      message: `${failure.reason}: ${failure.message}`,
    };
  }
}

async function contracts_check(ctx: IdxContext): Promise<DoctorCheck> {
  const pools = ctx.config.contracts.pools;
  const entries: { pool: string; address: string }[] = [];
  for (
    const [pool, runs] of Object.entries(pools).sort(([a], [b]) =>
      a.localeCompare(b)
    )
  ) {
    const raw = runs[ctx.run];
    if (raw === undefined) continue;
    entries.push({ pool, address: raw });
  }
  if (entries.length === 0) {
    return {
      name: "contracts",
      status: "warn",
      message: `no configured pools for run ${ctx.run}`,
    };
  }
  const missing: string[] = [];
  const errors: { pool: string; message: string }[] = [];
  for (const entry of entries) {
    try {
      const address = ethers.getAddress(entry.address);
      const code = await ctx.call(() =>
        ctx.provider.getCode(address, "latest")
      );
      if (!code || code === "0x") missing.push(entry.pool);
    } catch (e) {
      errors.push({ pool: entry.pool, message: message_of(e) });
    }
  }
  if (missing.length > 0 || errors.length > 0) {
    const parts = [];
    if (missing.length > 0) parts.push(`missing code: ${missing.join(", ")}`);
    if (errors.length > 0) {
      parts.push(
        `lookup errors: ${
          errors.map((item) => `${item.pool} (${item.message})`).join(", ")
        }`,
      );
    }
    return {
      name: "contracts",
      status: "fail",
      message: parts.join("; "),
      details: { checked: entries.length, missing, errors },
    };
  }
  return {
    name: "contracts",
    status: "ok",
    message: `${entries.length} configured pool contract(s) have code`,
    details: { checked: entries.length },
  };
}

function cache_write_check(ctx: IdxContext): DoctorCheck {
  const root = ctx.cache_root;
  const probe = `${root}/.banq-idx-probe-${ctx.now()}-${
    Math.random().toString(16).slice(2)
  }`;
  const payload = `banq-idx probe ${ctx.now()}`;
  let created = false;
  try {
    Deno.mkdirSync(root, { recursive: true });
    Deno.writeTextFileSync(probe, payload);
    created = true;
    const read = Deno.readTextFileSync(probe);
    if (read !== payload) {
      throw new Error("probe read-back mismatch");
    }
    return {
      name: "cache_write",
      status: "ok",
      message: `cache directory is writable: ${root}`,
      details: { path: root },
    };
  } catch (e) {
    const failure = check_error(e);
    return {
      name: "cache_write",
      status: "fail",
      message:
        `cannot write cache directory ${root}: ${failure.reason}: ${failure.message}`,
      details: { path: root },
    };
  } finally {
    if (created) {
      try {
        Deno.removeSync(probe);
      } catch {
        // best-effort cleanup; the probe is not a cache .json file
      }
    }
  }
}

function cache_integrity_check(ctx: IdxContext): DoctorCheck {
  try {
    const entries = list_acma_cache(ctx.cache_root, ctx.chain_id);
    const invalid = entries.filter((entry) => !entry.valid);
    if (invalid.length > 0) {
      return {
        name: "cache_integrity",
        status: "fail",
        message: `${invalid.length} invalid ACMA cache file(s): ${
          invalid.map((entry) => entry.file).join(", ")
        }`,
        details: { entries: entries.length, invalid: invalid.length },
      };
    }
    return {
      name: "cache_integrity",
      status: "ok",
      message:
        `${entries.length} ACMA cache file(s) valid for chain ${ctx.chain_id}`,
      details: { entries: entries.length, invalid: 0 },
    };
  } catch (e) {
    const failure = check_error(e);
    return {
      name: "cache_integrity",
      status: "fail",
      message: `${failure.reason}: ${failure.message}`,
    };
  }
}

export function render_doctor(data: DoctorData): string {
  const lines = [
    `network: ${data.network} (chain ${data.chain_id}) run=${data.run}`,
    ...data.checks.map((check) =>
      `${check.status.padEnd(4)} ${check.name}: ${check.message}`
    ),
  ];
  lines.push(data.ok ? "result: ok" : "result: failed");
  return lines.join("\n");
}

export async function doctor(
  ctx: IdxContext,
  _args: IdxArgs,
): Promise<IdxCommandResult> {
  const checks: DoctorCheck[] = [
    config_check(ctx),
    await provider_check(ctx),
    await contracts_check(ctx),
    cache_write_check(ctx),
    cache_integrity_check(ctx),
  ];
  const ok = checks.every((check) => check.status !== "fail");
  const data: DoctorData = {
    ok,
    network: ctx.network,
    chain_id: ctx.chain_id,
    run: ctx.run,
    checks,
  };
  return {
    data: data as unknown as Record<string, unknown>,
    text: render_doctor(data),
    exit_code: ok ? 0 : 1,
  };
}
