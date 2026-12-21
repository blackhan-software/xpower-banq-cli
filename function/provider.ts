import type { ethers } from "ethers";

export function require_provider(
  signer: ethers.Signer,
): ethers.Provider {
  const provider = signer.provider;
  if (provider === null || provider === undefined) {
    throw new Error("signer has no provider");
  }
  return provider;
}

import { createProviderFromUrl, ProviderPool } from "./provider-pool.ts";

export type ProviderRing = {
  /** Provider-only access. Constructs no signer. */
  provider: ethers.AbstractProvider;
  destroy: () => void;
};

/**
 * Build a provider for one or more RPC endpoints.
 *
 * A single URL returns the ethers provider directly; multiple URLs are wrapped
 * in `ProviderPool` (sticky affinity, cooldown, circular rotation) by patching
 * the active provider's `send`/`on`/`destroy` to delegate to the pool. No
 * signer and no wallet are ever constructed here.
 *
 * @param urls — RPC endpoints (http/https/ws/wss)
 * @throws when `urls` contains no usable endpoint
 */
export function provider_ring(
  urls: string[],
  options: { start_index?: number } = {},
): ProviderRing {
  const unique = [...new Set(urls.map((u) => u.trim()).filter(Boolean))];
  const [first] = unique;
  if (first === undefined) {
    throw new Error("missing provider URL");
  }
  if (unique.length === 1) {
    const provider = createProviderFromUrl(first);
    return { provider, destroy: () => provider.destroy() };
  }
  const pool = new ProviderPool(unique, undefined, {
    start_index: options.start_index,
  });
  const primary = pool.active() as unknown as Record<string, unknown>;
  primary.send = (method: string, params: unknown[]) =>
    pool.send(method, params);
  // ethers' initial network detection calls the private `_send` primitive
  // directly, bypassing `send`. Route it through the pool as well so an
  // unhealthy starting endpoint does not block startup.
  primary._send = async (payload: unknown): Promise<unknown[]> => {
    if (Array.isArray(payload)) {
      const results: unknown[] = [];
      for (const item of payload) {
        results.push(
          ...await (primary._send as (p: unknown) => Promise<
            unknown[]
          >)(item),
        );
      }
      return results;
    }
    const request = payload as {
      id?: unknown;
      method: string;
      params?: unknown[];
    };
    const result = await pool.send(request.method, request.params ?? []);
    return [{ id: request.id, jsonrpc: "2.0", result }];
  };
  primary.destroy = () => pool.destroy();
  primary.on = (event: string, cb: (...args: unknown[]) => void) => {
    pool.on(event, cb);
    return primary;
  };
  return {
    provider: primary as unknown as ethers.AbstractProvider,
    destroy: () => pool.destroy(),
  };
}

/**
 * @returns an ethers provider backed by the given RPC endpoints
 */
export function provider(urls: string[]): ethers.AbstractProvider {
  return provider_ring(urls).provider;
}

export default provider;
