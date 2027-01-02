import { assertEquals } from "@std/assert";
import type { Registry } from "../../env/registry.ts";
import { type EventContractManifest, EventSource } from "./source.ts";

function source(): EventSource {
  return new EventSource({
    provider: {} as never,
    chain_id: 43113,
    run: "v12a",
    registry: () => Promise.resolve({} as Registry),
  });
}

const MARKET = "0x0000000000000000000000000000000000000001";
const ASSET = "0x0000000000000000000000000000000000000002";

function manifest(
  family: EventContractManifest["family"],
): EventContractManifest {
  return {
    address: "0x0000000000000000000000000000000000000003",
    run: "v12a",
    family,
    market_token: MARKET,
    asset: ASSET,
  };
}

Deno.test("EventSource.market_token_of: per-family priority", () => {
  const s = source();
  const event = { token_address: null } as never;
  assertEquals(s.market_token_of(event, manifest("position")), MARKET);
  assertEquals(s.market_token_of(event, manifest("wrapper")), MARKET);
  assertEquals(s.market_token_of(event, manifest("vault")), ASSET);
  assertEquals(
    s.market_token_of(event, {
      ...manifest("wrapper"),
      market_token: undefined,
    }),
    ASSET,
  );
  assertEquals(
    s.market_token_of(event, {
      ...manifest("vault"),
      asset: undefined,
    }),
    MARKET,
  );
  assertEquals(
    s.market_token_of({ token_address: ASSET } as never, manifest("vault")),
    ASSET,
  );
});
