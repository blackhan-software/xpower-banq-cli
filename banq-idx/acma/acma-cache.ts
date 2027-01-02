import type {
  AcmaCacheData,
  AcmaEvent,
  AcmaEventJson,
  AcmaEventKind,
} from "./acma-types.ts";

export type CacheEnv = {
  get(key: string): string | undefined;
};

/**
 * Returns the cache directory path.
 */
export function acma_cache_dir(env: CacheEnv = Deno.env): string {
  const xdg = env.get("XDG_CACHE_HOME");
  if (xdg) {
    return `${xdg}/banq-cli/acma`;
  }
  const local = env.get("LOCALAPPDATA");
  if (local) {
    return `${local}/banq-cli/acma`;
  }
  const home = env.get("HOME") ?? ".";
  return `${home}/.cache/banq-cli/acma`;
}

/**
 * Returns the cache file path for a given chain and contract.
 */
function cache_path(
  chain_id: number,
  acma_address: string,
  root?: string,
): string {
  return `${root ?? acma_cache_dir()}/${chain_id}-${acma_address}.json`;
}

/**
 * Load cached events, or null if no cache exists or the cache is invalid.
 */
export function load_cache(
  chain_id: number,
  acma_address: string,
  root?: string,
): AcmaCacheData | null {
  const path = cache_path(chain_id, acma_address, root);
  try {
    const text = Deno.readTextFileSync(path);
    const checked = validate_cache_data(JSON.parse(text));
    const data = checked.data;
    if (data === undefined) return null;
    if (data.chainId !== chain_id || data.acma !== acma_address) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

/**
 * Save events to cache atomically.
 */
export function save_cache(
  chain_id: number,
  acma_address: string,
  from_block: number,
  to_block: number,
  events: AcmaEvent[],
  root?: string,
): void {
  const dir = root ?? acma_cache_dir();
  try {
    Deno.mkdirSync(dir, { recursive: true });
  } catch {
    // directory may already exist
  }
  const data: AcmaCacheData = {
    chainId: chain_id,
    acma: acma_address,
    fromBlock: from_block,
    toBlock: to_block,
    events: events.map(event_to_json),
  };
  const path = cache_path(chain_id, acma_address, root);
  const tmp = `${path}.tmp.${Date.now()}`;
  Deno.writeTextFileSync(tmp, JSON.stringify(data, null, 2));
  Deno.renameSync(tmp, path);
}

/**
 * Convert cached JSON events back to AcmaEvent[].
 */
export function events_from_cache(data: AcmaCacheData): AcmaEvent[] {
  return data.events.map(json_to_event);
}

function event_to_json(ev: AcmaEvent): AcmaEventJson {
  return {
    block: ev.block,
    logIndex: ev.logIndex,
    txHash: ev.txHash,
    kind: ev.kind,
    ...(ev.roleId !== undefined && { roleId: ev.roleId.toString() }),
    ...(ev.account !== undefined && { account: ev.account.toString() }),
    ...(ev.delay !== undefined && { delay: ev.delay }),
    ...(ev.since !== undefined && { since: ev.since }),
    ...(ev.newMember !== undefined && { newMember: ev.newMember }),
    ...(ev.label !== undefined && { label: ev.label }),
    ...(ev.admin !== undefined && { admin: ev.admin.toString() }),
    ...(ev.guardian !== undefined && { guardian: ev.guardian.toString() }),
    ...(ev.target !== undefined && { target: ev.target.toString() }),
    ...(ev.selector !== undefined && { selector: ev.selector }),
    ...(ev.closed !== undefined && { closed: ev.closed }),
    ...(ev.operationId !== undefined && { operationId: ev.operationId }),
    ...(ev.nonce !== undefined && { nonce: ev.nonce }),
    ...(ev.schedule !== undefined && { schedule: ev.schedule }),
    ...(ev.caller !== undefined && { caller: ev.caller.toString() }),
    ...(ev.data !== undefined && { data: ev.data }),
  };
}

function json_to_event(json: AcmaEventJson): AcmaEvent {
  return {
    block: json.block,
    logIndex: json.logIndex,
    txHash: json.txHash,
    kind: json.kind,
    ...(json.roleId !== undefined && { roleId: BigInt(json.roleId) }),
    ...(json.account !== undefined && { account: BigInt(json.account) }),
    ...(json.delay !== undefined && { delay: json.delay }),
    ...(json.since !== undefined && { since: json.since }),
    ...(json.newMember !== undefined && { newMember: json.newMember }),
    ...(json.label !== undefined && { label: json.label }),
    ...(json.admin !== undefined && { admin: BigInt(json.admin) }),
    ...(json.guardian !== undefined && { guardian: BigInt(json.guardian) }),
    ...(json.target !== undefined && { target: BigInt(json.target) }),
    ...(json.selector !== undefined && { selector: json.selector }),
    ...(json.closed !== undefined && { closed: json.closed }),
    ...(json.operationId !== undefined && {
      operationId: json.operationId,
    }),
    ...(json.nonce !== undefined && { nonce: json.nonce }),
    ...(json.schedule !== undefined && { schedule: json.schedule }),
    ...(json.caller !== undefined && { caller: BigInt(json.caller) }),
    ...(json.data !== undefined && { data: json.data }),
  };
}

export type AcmaCacheFile = {
  path: string;
  file: string;
  chain_id: number | null;
  acma: string | null;
  from_block: number | null;
  to_block: number | null;
  events: number | null;
  size_bytes: number;
  modified_at: string | null;
  valid: boolean;
  error: string | null;
};

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function valid_block(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

const EVENT_KINDS = new Set<AcmaEventKind>([
  "granted",
  "revoked",
  "labeled",
  "adm-set",
  "grd-set",
  "grant·dt",
  "fn-role",
  "tgt·dt",
  "closed",
  "op·sched",
  "op·exec",
  "op·cancel",
]);

function valid_event_json(value: unknown): boolean {
  if (!is_record(value)) return false;
  if (!valid_block(value.block)) return false;
  if (
    typeof value.logIndex !== "number" || !Number.isInteger(value.logIndex) ||
    value.logIndex < 0
  ) {
    return false;
  }
  if (typeof value.txHash !== "string" || value.txHash.length === 0) {
    return false;
  }
  if (
    typeof value.kind !== "string" ||
    !EVENT_KINDS.has(value.kind as AcmaEventKind)
  ) {
    return false;
  }
  for (const key of ["delay", "since", "nonce", "schedule"]) {
    const field = value[key];
    if (
      field !== undefined &&
      (typeof field !== "number" || !Number.isInteger(field))
    ) {
      return false;
    }
  }
  return true;
}

function validate_cache_data(
  value: unknown,
): { data?: AcmaCacheData; error?: string } {
  if (!is_record(value)) return { error: "cache root is not an object" };
  if (
    typeof value.chainId !== "number" || !Number.isInteger(value.chainId) ||
    value.chainId <= 0
  ) {
    return { error: "cache chainId is invalid" };
  }
  if (typeof value.acma !== "string" || value.acma.length === 0) {
    return { error: "cache acma is invalid" };
  }
  if (!valid_block(value.fromBlock) || !valid_block(value.toBlock)) {
    return { error: "cache block range is invalid" };
  }
  if (value.fromBlock > value.toBlock) {
    return { error: "cache block range is reversed" };
  }
  if (!Array.isArray(value.events)) {
    return { error: "cache events is not an array" };
  }
  if (!value.events.every(valid_event_json)) {
    return { error: "cache events are invalid: event shape is invalid" };
  }
  try {
    events_from_cache(value as unknown as AcmaCacheData);
  } catch (e) {
    return {
      error: `cache events are invalid: ${
        e instanceof Error ? e.message : String(e)
      }`,
    };
  }
  return { data: value as unknown as AcmaCacheData };
}

/** Validate raw cache data, returning null when the cache is invalid. */
export function validate_acma_cache_data(
  value: unknown,
): AcmaCacheData | null {
  return validate_cache_data(value).data ?? null;
}

/**
 * List and validate ACMA cache files in the cache directory.
 *
 * Never creates or modifies files. Invalid/corrupt files are returned with
 * `valid: false` and an error message so operational checks can report them.
 */
export function list_acma_cache(
  root?: string,
  chain_id?: number,
): AcmaCacheFile[] {
  const dir = root ?? acma_cache_dir();
  let entries: Deno.DirEntry[];
  try {
    entries = [...Deno.readDirSync(dir)];
  } catch {
    return [];
  }
  const out: AcmaCacheFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile || !entry.name.endsWith(".json")) continue;
    const path = `${dir}/${entry.name}`;
    let size_bytes = 0;
    let modified_at: string | null = null;
    try {
      const stat = Deno.statSync(path);
      size_bytes = stat.size;
      modified_at = stat.mtime === null ? null : stat.mtime.toISOString();
    } catch {
      // report the file as unreadable below
    }
    let parsed: unknown;
    let error: string | null = null;
    try {
      parsed = JSON.parse(Deno.readTextFileSync(path));
    } catch (e) {
      error = `cache file is not valid JSON: ${
        e instanceof Error ? e.message : String(e)
      }`;
    }
    const checked = error === null ? validate_cache_data(parsed) : { error };
    const data = checked.data;
    if (data !== undefined) {
      const name_parts = entry.name.slice(0, -".json".length).split("-");
      const file_chain = Number(name_parts[0]);
      const file_acma = name_parts.slice(1).join("-");
      if (file_chain !== data.chainId) {
        error =
          `cache chainId ${data.chainId} does not match file ${entry.name}`;
      } else if (file_acma.toLowerCase() !== data.acma.toLowerCase()) {
        error = `cache acma ${data.acma} does not match file ${entry.name}`;
      }
    } else {
      error = checked.error ?? "cache file is invalid";
    }
    if (chain_id !== undefined) {
      const entry_chain = data?.chainId ??
        (() => {
          const parsed_chain = Number(entry.name.split("-")[0]);
          return Number.isInteger(parsed_chain) ? parsed_chain : null;
        })();
      if (entry_chain !== chain_id) continue;
    }
    const ok = error === null && data !== undefined;
    out.push({
      path,
      file: entry.name,
      chain_id: data?.chainId ?? null,
      acma: data?.acma ?? null,
      from_block: data?.fromBlock ?? null,
      to_block: data?.toBlock ?? null,
      events: data?.events.length ?? null,
      size_bytes,
      modified_at,
      valid: ok,
      error: ok ? null : error,
    });
  }
  out.sort((a, b) => a.file.localeCompare(b.file));
  return out;
}
