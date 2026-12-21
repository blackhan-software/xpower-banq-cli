import { assertEquals, assertRejects } from "@std/assert";
import { type PooledProvider, ProviderPool } from "./provider-pool.ts";

type Fake = {
  provider: PooledProvider;
  calls: () => number;
};

/**
 * Build a fake provider whose `send` runs `impl`, counting invocations.
 */
function fake(
  impl: (method: string, params: unknown[], call: number) => unknown,
): Fake {
  let calls = 0;
  const provider: PooledProvider = {
    send: (method, params) => {
      calls += 1;
      try {
        return Promise.resolve(impl(method, params, calls));
      } catch (e) {
        return Promise.reject(e);
      }
    },
    on: () => provider,
  };
  return { provider, calls: () => calls };
}

function error_with(message: string, info?: Record<string, unknown>): Error {
  const e = new Error(message) as Error & { info?: unknown };
  if (info !== undefined) e.info = info;
  return e;
}

/**
 * Mimic ethers' CALL_EXCEPTION wrapper around a JSON-RPC `eth_call` error.
 */
function call_exception(
  message: string,
  raw: { code?: unknown; message?: string; data?: unknown },
): Error {
  return Object.assign(error_with(message, { error: raw }), {
    code: "CALL_EXCEPTION",
  });
}

/** Always fails with a plain 5xx-style error. */
function down(): Fake {
  return fake(() => {
    throw error_with("boom", { responseStatus: "500" });
  });
}

Deno.test("provider-pool: fails over to a healthy endpoint", async () => {
  const bad = down();
  const good = fake(() => "ok");
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? bad.provider : good.provider),
    {
      start_index: 0,
      cooldown_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 1,
    },
  );
  assertEquals(await pool.send("eth_blockNumber", []), "ok");
  assertEquals(bad.calls(), 1);
  assertEquals(good.calls(), 1);
});

Deno.test("provider-pool: skips a cooled provider on the next call", async () => {
  const bad = down();
  const good = fake(() => "ok");
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? bad.provider : good.provider),
    {
      start_index: 0,
      cooldown_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 1,
    },
  );
  await pool.send("eth_blockNumber", []);
  await pool.send("eth_blockNumber", []);
  assertEquals(bad.calls(), 1); // only the first call tried "a"
  assertEquals(good.calls(), 2);
});

Deno.test("provider-pool: retries full cycles then throws last error", async () => {
  const a = down();
  const b = down();
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? a.provider : b.provider),
    {
      start_index: 0,
      cooldown_ms: 1,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 2,
    },
  );
  await assertRejects(
    () => pool.send("eth_blockNumber", []),
    Error,
    "boom",
  );
  // 2 providers × 2 cycles
  assertEquals(a.calls(), 2);
  assertEquals(b.calls(), 2);
});

Deno.test("provider-pool: eth_call revert does not rotate or cool down", async () => {
  const revert = call_exception("missing revert data", {
    code: -32000,
    message: "execution reverted",
  });
  const a = fake((_method, _params, call) => {
    if (call === 1) throw revert;
    return "ok";
  });
  const b = fake(() => "ok");
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? a.provider : b.provider),
    {
      start_index: 0,
      cooldown_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 3,
    },
  );
  await assertRejects(
    () => pool.send("eth_call", []),
    Error,
    "missing revert data",
  );
  assertEquals(a.calls(), 1);
  assertEquals(b.calls(), 0);
  // "a" was not cooled down, so the next call still uses it
  assertEquals(await pool.send("eth_call", []), "ok");
  assertEquals(a.calls(), 2);
  assertEquals(b.calls(), 0);
});

Deno.test("provider-pool: eth_call custom revert data is surfaced immediately", async () => {
  const revert = call_exception("execution reverted (unknown custom error)", {
    code: 3,
    message: "execution reverted",
    data: "0x12345678",
  });
  const a = fake(() => {
    throw revert;
  });
  const b = fake(() => "ok");
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? a.provider : b.provider),
    {
      start_index: 0,
      cooldown_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 3,
    },
  );
  await assertRejects(
    () => pool.send("eth_call", []),
    Error,
    "unknown custom error",
  );
  assertEquals(a.calls(), 1);
  assertEquals(b.calls(), 0);
});

Deno.test("provider-pool: non-revert eth_call failure still fails over", async () => {
  const node_error = call_exception("missing revert data", {
    code: -32005,
    message: "rate limit exceeded",
  });
  const bad = fake(() => {
    throw node_error;
  });
  const good = fake(() => "ok");
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? bad.provider : good.provider),
    {
      start_index: 0,
      cooldown_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 1,
    },
  );
  assertEquals(await pool.send("eth_call", []), "ok");
  assertEquals(bad.calls(), 1);
  assertEquals(good.calls(), 1);
});

Deno.test("provider-pool: getLogs range limit surfaces immediately without failover", async () => {
  const limited = fake((method) => {
    if (method === "eth_getLogs") {
      throw error_with(
        "block range too large: total block range exceeds the maximum of 100 blocks",
      );
    }
    return "simple";
  });
  const other = fake(() => "ok");
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? limited.provider : other.provider),
    {
      start_index: 0,
      cooldown_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 3,
    },
  );
  await assertRejects(
    () => pool.send("eth_getLogs", []),
    Error,
    "maximum of 100 blocks",
  );
  assertEquals(limited.calls(), 1);
  assertEquals(other.calls(), 0);
  // The endpoint was not cooled or marked log-incapable by the range error.
  assertEquals(await pool.send("eth_blockNumber", []), "simple");
  assertEquals(limited.calls(), 2);
  assertEquals(other.calls(), 0);
});

Deno.test("provider-pool: marks getLogs-incapable provider and skips it", async () => {
  const no_logs = fake((method) => {
    if (method === "eth_getLogs") {
      throw error_with(
        '{"message":"ranges over 10000 blocks are not supported on free plan"}',
      );
    }
    return "simple";
  });
  const good = fake(() => "logs");
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? no_logs.provider : good.provider),
    {
      start_index: 0,
      cooldown_ms: 1,
      log_incapable_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 1,
    },
  );
  assertEquals(await pool.send("eth_getLogs", []), "logs");
  assertEquals(no_logs.calls(), 1);
  // second log query skips "a" entirely (log_incapable), even after cooldown
  assertEquals(await pool.send("eth_getLogs", []), "logs");
  assertEquals(no_logs.calls(), 1);
  assertEquals(good.calls(), 2);
});

Deno.test("provider-pool: log-incapability does not block simple calls", async () => {
  const no_logs = fake((method) => {
    if (method === "eth_getLogs") {
      throw error_with('{"message":"block span exceeds the limit 10000"}');
    }
    return "simple";
  });
  const good = fake((method) => (method === "eth_getLogs" ? "logs" : "good"));
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? no_logs.provider : good.provider),
    {
      start_index: 0,
      cooldown_ms: 1,
      log_incapable_ms: 1,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 1,
    },
  );
  // "a" serves a simple call before any getLogs failure
  assertEquals(await pool.send("eth_blockNumber", []), "simple");
  assertEquals(no_logs.calls(), 1);
  // getLogs fails on "a" and succeeds on "b"
  assertEquals(await pool.send("eth_getLogs", []), "logs");
  assertEquals(no_logs.calls(), 2);
  // a later simple call still succeeds (log-incapability is method-scoped)
  const result = await pool.send("eth_blockNumber", []);
  assertEquals(result === "simple" || result === "good", true);
});

Deno.test("provider-pool: honors Retry-After when backing off", async () => {
  const a = fake(() => {
    throw error_with("slow down", {
      responseStatus: "429",
      responseHeaders: { "retry-after": "0.05" },
    });
  });
  const pool = new ProviderPool(
    ["a"],
    () => a.provider,
    {
      start_index: 0,
      cooldown_ms: 1,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 2,
    },
  );
  const start = Date.now();
  await assertRejects(
    () => pool.send("eth_blockNumber", []),
    Error,
    "slow down",
  );
  // one backoff of >= 50ms between cycles
  assertEquals(Date.now() - start >= 40, true);
});

Deno.test("provider-pool: a patched provider.on does not recurse", () => {
  const events: string[] = [];
  const provider: PooledProvider = {
    send: () => Promise.resolve(null),
    on: (event) => {
      events.push(event);
      return provider;
    },
  };
  const pool = new ProviderPool(["a"], () => provider, { start_index: 0 });
  // mimic pk-wallet: the returned primary delegates `on` back to the pool
  const primary = pool.active() as unknown as {
    on: (event: string, cb: (...args: unknown[]) => void) => unknown;
  };
  primary.on = (event, cb) => {
    pool.on(event, cb);
    return primary;
  };
  // would stack-overflow without the captured-original `on`
  primary.on("error", () => {});
  assertEquals(events, ["error"]);
});

Deno.test("provider-pool: retries null block lookups on the next endpoint", async () => {
  const missing = fake((method) =>
    method === "eth_getBlockByNumber" ? null : "other"
  );
  const good = fake(() => ({ number: 1 }));
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? missing.provider : good.provider),
    {
      start_index: 0,
      cooldown_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 1,
    },
  );
  assertEquals(
    await pool.send("eth_getBlockByNumber", ["0x1", false]),
    { number: 1 },
  );
  assertEquals(missing.calls(), 1);
  assertEquals(good.calls(), 1);
});

Deno.test("provider-pool: returns null when every endpoint has no block", async () => {
  const first = fake(() => null);
  const second = fake(() => null);
  const pool = new ProviderPool(
    ["a", "b"],
    (url) => (url === "a" ? first.provider : second.provider),
    {
      start_index: 0,
      cooldown_ms: 10_000,
      base_backoff_ms: 1,
      max_backoff_ms: 2,
      max_cycles: 3,
    },
  );
  assertEquals(
    await pool.send("eth_getBlockByNumber", ["0x99", false]),
    null,
  );
  assertEquals(first.calls(), 1);
  assertEquals(second.calls(), 1);
});
