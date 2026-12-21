import { assertEquals } from "@std/assert";
import { provider_ring } from "./provider.ts";

Deno.test("provider_ring: network detection fails over from a throttled endpoint", async () => {
  const bad = Deno.serve(
    { hostname: "127.0.0.1", port: 0 },
    () => new Response("rate limited", { status: 429 }),
  );
  const good = Deno.serve(
    { hostname: "127.0.0.1", port: 0 },
    async (req) => {
      const body = await req.json() as { id?: unknown; method?: string };
      const result = body.method === "eth_chainId" ? "0xa86a" : "0x64";
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result,
      });
    },
  );
  const ring = provider_ring(
    [
      `http://127.0.0.1:${bad.addr.port}`,
      `http://127.0.0.1:${good.addr.port}`,
    ],
    { start_index: 0 },
  );
  try {
    const network = await ring.provider.getNetwork();
    assertEquals(Number(network.chainId), 43114);
    assertEquals(await ring.provider.getBlockNumber(), 100);
  } finally {
    ring.destroy();
    await bad.shutdown();
    await good.shutdown();
  }
});
