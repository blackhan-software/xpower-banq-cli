export type FakeRpc = {
  url: string;
  shutdown: () => Promise<void>;
};

/**
 * Minimal JSON-RPC endpoint that answers `eth_chainId` and nothing else.
 * Used for startup handshakes without touching a public network.
 */
export function fake_rpc(chain_id = 43113): FakeRpc {
  const result = `0x${chain_id.toString(16)}`;
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (request) => {
      const body = await request.json();
      const one = (item: { id?: unknown; method?: string }) => ({
        jsonrpc: "2.0",
        id: item.id ?? null,
        result: item.method === "eth_chainId" ? result : "0x0",
      });
      return Response.json(
        Array.isArray(body) ? body.map(one) : one(body),
      );
    },
  );
  return {
    url: `http://127.0.0.1:${server.addr.port}`,
    shutdown: () => server.shutdown(),
  };
}
