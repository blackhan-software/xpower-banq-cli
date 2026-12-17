import { assertEquals } from "@std/assert";
import { wallet } from "./index.ts";
import { require_provider } from "../function/provider.ts";

Deno.test(
  "wallet: generated private key does not mutate caller options",
  { permissions: { env: true } },
  async () => {
    const options = { provider_url: "http://127.0.0.1:1" };
    const account = await wallet(options as never, true);
    assertEquals("private_key" in options, false);
    assertEquals(account.account.startsWith("0x"), true);
  },
);

Deno.test("require_provider: throws a clear error without provider", () => {
  const signer = { provider: null } as unknown as Parameters<
    typeof require_provider
  >[0];
  let message = "";
  try {
    require_provider(signer);
  } catch (e) {
    message = e instanceof Error ? e.message : String(e);
  }
  assertEquals(message, "signer has no provider");
});
