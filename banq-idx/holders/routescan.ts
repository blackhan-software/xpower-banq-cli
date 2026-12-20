import { ethers } from "ethers";

import type { RawHolder } from "./model.ts";
import { IndexError } from "../engine/error.ts";

export type { RawHolder } from "./model.ts";

/** Match `banq-app`'s three-minute holder-list freshness window. */
export const DEFAULT_HOLDER_TTL_MS = 180_000;
/** Bound the in-process cache for a long-lived stdio server. */
export const MAX_HOLDER_CACHE_ENTRIES = 128;
/** Per-attempt explorer deadline; retries stay within the tool deadline. */
export const ROUTESCAN_TIMEOUT_MS = 6_000;

export type Network = "mainnet" | "testnet";

export type RoutescanFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export type HolderPage = {
  holders: RawHolder[];
  /** Number of entries the explorer returned before filtering. */
  returned: number;
  /** Malformed entries that were skipped. */
  skipped: number;
  fetched_at: number;
  cached: boolean;
  age_ms: number;
};

export type RoutescanHolderListOptions = {
  network: Network;
  chain_id: number;
  api_key?: string;
  ttl_ms?: number;
  max_entries?: number;
  timeout_ms?: number;
  fetch?: RoutescanFetch;
  now?: () => number;
};

type CacheEntry = {
  holders: RawHolder[];
  returned: number;
  skipped: number;
  fetched_at: number;
};

class PageFailure extends Error {
  readonly error: IndexError;
  readonly retryable: boolean;

  constructor(error: IndexError, retryable: boolean) {
    super(error.message);
    this.error = error;
    this.retryable = retryable;
  }
}

function safe_message(message: string): string {
  return message
    // deno-lint-ignore no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .replace(/(apikey|api_key)=[^\s&]+/gi, "$1=***")
    .trim()
    .slice(0, 200);
}

function is_abort(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    String((error as { name?: unknown }).name) === "AbortError";
}

function parse_rows(result: unknown[]): {
  holders: RawHolder[];
  returned: number;
  skipped: number;
} {
  let skipped = 0;
  const holders: RawHolder[] = [];
  for (const item of result) {
    if (item === null || typeof item !== "object") {
      skipped++;
      continue;
    }
    const row = item as Record<string, unknown>;
    const raw_address = row.TokenHolderAddress;
    const raw_quantity = row.TokenHolderQuantity;
    if (
      typeof raw_address !== "string" ||
      !/^0x[0-9a-fA-F]{40}$/.test(raw_address) ||
      (typeof raw_quantity !== "string" && typeof raw_quantity !== "number")
    ) {
      skipped++;
      continue;
    }
    const quantity_text = String(raw_quantity);
    if (!/^\d+$/.test(quantity_text)) {
      skipped++;
      continue;
    }
    let address: string;
    let quantity: bigint;
    try {
      address = ethers.getAddress(raw_address);
      quantity = BigInt(quantity_text);
    } catch {
      skipped++;
      continue;
    }
    if (quantity === 0n) continue;
    holders.push({ address, quantity });
  }
  holders.sort((a, b) => {
    if (a.quantity !== b.quantity) return a.quantity > b.quantity ? -1 : 1;
    return a.address.localeCompare(b.address);
  });
  return { holders, returned: result.length, skipped };
}

/**
 * Routescan `tokenholderlist` client with a per-key TTL cache and in-flight
 * coalescing. Mirrors the caching posture of `banq-app` to stay clear of
 * explorer rate limits.
 */
export class RoutescanHolderList {
  readonly #network: Network;
  readonly #chain_id: number;
  readonly #api_key: string | undefined;
  readonly #ttl_ms: number;
  readonly #max_entries: number;
  readonly #timeout_ms: number;
  readonly #fetch: RoutescanFetch;
  readonly #now: () => number;
  readonly #cache = new Map<string, CacheEntry>();
  readonly #inflight = new Map<string, Promise<CacheEntry>>();

  constructor(options: RoutescanHolderListOptions) {
    this.#network = options.network;
    this.#chain_id = options.chain_id;
    const key = options.api_key?.trim();
    this.#api_key = key ? key : undefined;
    this.#ttl_ms = options.ttl_ms ?? DEFAULT_HOLDER_TTL_MS;
    this.#max_entries = options.max_entries ?? MAX_HOLDER_CACHE_ENTRIES;
    this.#timeout_ms = options.timeout_ms ?? ROUTESCAN_TIMEOUT_MS;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#now = options.now ?? (() => Date.now());
  }

  /**
   * Fetch a page of token holders, reusing a fresh cached page when possible.
   */
  async list(
    contract_address: string,
    page: number,
    offset: number,
  ): Promise<HolderPage> {
    const key =
      `${this.#network}:${this.#chain_id}:${contract_address.toLowerCase()}:${page}:${offset}`;
    const now = this.#now();
    const hit = this.#cache.get(key);
    if (
      hit !== undefined && now >= hit.fetched_at &&
      now - hit.fetched_at < this.#ttl_ms
    ) {
      // Refresh insertion order so the eviction pass drops the least recently
      // used entry.
      this.#cache.delete(key);
      this.#cache.set(key, hit);
      return this.page_of(hit, now, true);
    }
    if (hit !== undefined) this.#cache.delete(key);

    const existing = this.#inflight.get(key);
    const pending = existing ??
      this.load(contract_address, page, offset).then((entry) => {
        this.store(key, entry);
        return entry;
      }).finally(() => {
        this.#inflight.delete(key);
      });
    if (existing === undefined) this.#inflight.set(key, pending);
    const entry = await pending;
    return this.page_of(entry, this.#now(), false);
  }

  /** Drop every cached page and pending fetch reference. */
  clear(): void {
    this.#cache.clear();
    this.#inflight.clear();
  }

  private page_of(
    entry: CacheEntry,
    now: number,
    cached: boolean,
  ): HolderPage {
    return {
      holders: entry.holders,
      returned: entry.returned,
      skipped: entry.skipped,
      fetched_at: entry.fetched_at,
      cached,
      age_ms: Math.max(0, now - entry.fetched_at),
    };
  }

  private store(key: string, entry: CacheEntry): void {
    const now = this.#now();
    for (const [cached_key, cached] of this.#cache) {
      if (now < cached.fetched_at || now - cached.fetched_at >= this.#ttl_ms) {
        this.#cache.delete(cached_key);
      }
    }
    this.#cache.delete(key);
    while (this.#cache.size >= this.#max_entries) {
      const oldest = this.#cache.keys().next().value;
      if (oldest === undefined) break;
      this.#cache.delete(oldest);
    }
    this.#cache.set(key, entry);
  }

  private async load(
    contract_address: string,
    page: number,
    offset: number,
  ): Promise<CacheEntry> {
    let failure: PageFailure | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const page_rows = await this.read_page(
          contract_address,
          page,
          offset,
        );
        return {
          ...page_rows,
          fetched_at: this.#now(),
        };
      } catch (e) {
        if (e instanceof PageFailure && e.retryable && attempt === 0) {
          failure = e;
          continue;
        }
        if (e instanceof PageFailure) throw e.error;
        throw e;
      }
    }
    throw failure?.error ??
      new IndexError("explorer_unavailable", "Routescan request failed");
  }

  private async read_page(
    contract_address: string,
    page: number,
    offset: number,
  ): Promise<{ holders: RawHolder[]; returned: number; skipped: number }> {
    const network = this.#network;
    const url = new URL(
      `https://api.routescan.io/v2/network/${network}/evm/${this.#chain_id}/etherscan/api`,
    );
    url.searchParams.set("module", "token");
    url.searchParams.set("action", "tokenholderlist");
    url.searchParams.set("contractaddress", contract_address);
    url.searchParams.set("page", String(page));
    url.searchParams.set("offset", String(offset));
    if (this.#api_key !== undefined) {
      url.searchParams.set("apikey", this.#api_key);
    }
    // Match banq-app's minute-bucketed cache buster so a refetch after the TTL
    // is not served a stale intermediary cache entry.
    url.searchParams.set(
      "code",
      new Date(this.#now()).toISOString().slice(0, 16),
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeout_ms);
    let response: Response;
    try {
      response = await this.#fetch(url.toString(), {
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
    } catch (e) {
      if (is_abort(e)) {
        throw new PageFailure(
          new IndexError("timeout", "Routescan request timed out"),
          false,
        );
      }
      throw new PageFailure(
        new IndexError("explorer_unavailable", "Routescan request failed"),
        true,
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 429) {
      throw new PageFailure(
        new IndexError(
          "explorer_rate_limited",
          "Routescan rate limited (HTTP 429)",
        ),
        false,
      );
    }
    if (!response.ok) {
      const retryable = response.status >= 500;
      throw new PageFailure(
        new IndexError(
          "explorer_unavailable",
          `Routescan HTTP ${response.status}`,
        ),
        retryable,
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(await response.text());
    } catch {
      throw new PageFailure(
        new IndexError(
          "explorer_unavailable",
          "Routescan returned invalid JSON",
        ),
        false,
      );
    }
    if (payload === null || typeof payload !== "object") {
      throw new PageFailure(
        new IndexError(
          "explorer_unavailable",
          "Routescan returned malformed data",
        ),
        false,
      );
    }
    const data = payload as Record<string, unknown>;
    const status = String(data.status ?? "");
    const message = typeof data.message === "string" ? data.message : "";
    if (/rate limit|too many requests|rate-limit/i.test(message)) {
      throw new PageFailure(
        new IndexError("explorer_rate_limited", safe_message(message)),
        false,
      );
    }
    if (status === "1") {
      if (!Array.isArray(data.result)) {
        throw new PageFailure(
          new IndexError(
            "explorer_unavailable",
            "Routescan returned a malformed holder list",
          ),
          false,
        );
      }
      return parse_rows(data.result);
    }
    if (status === "0") {
      const result = data.result;
      const empty = (Array.isArray(result) && result.length === 0) ||
        result === "" || result === null || result === undefined;
      if (empty || /no records|no result|not found/i.test(message)) {
        return { holders: [], returned: 0, skipped: 0 };
      }
      throw new PageFailure(
        new IndexError(
          "explorer_unavailable",
          `Routescan error: ${safe_message(message || "unknown error")}`,
        ),
        false,
      );
    }
    throw new PageFailure(
      new IndexError(
        "explorer_unavailable",
        "Routescan returned an unexpected status",
      ),
      false,
    );
  }
}
