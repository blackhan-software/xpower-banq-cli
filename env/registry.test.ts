import { AbiCoder, ethers } from "ethers";
import { assertEquals, assertRejects } from "@std/assert";
import { cache_clear } from "./cache-by.ts";
import {
  discover,
  discover_clear,
  discover_pools,
  resolve_token,
  symbolOf,
} from "./registry.ts";
import { set_registry_reverse } from "./registry-reverse.ts";
import { env_from_record } from "./env-source.ts";
import { address_by, prefix_by } from "./find-by.ts";

const IFACE = new ethers.Interface([
  "function tokens() view returns (address[])",
  "function oracle() view returns (address)",
  "function authority() view returns (address)",
  "function symbol() view returns (string)",
]);
const SEL = {
  tokens: IFACE.getFunction("tokens")!.selector,
  oracle: IFACE.getFunction("oracle")!.selector,
  authority: IFACE.getFunction("authority")!.selector,
  symbol: IFACE.getFunction("symbol")!.selector,
};

type MockPool = {
  address: string;
  tokens: string[];
  oracle: string;
  authority: string;
};
type MockConfig = {
  chainId: bigint;
  pools: MockPool[];
  symbols: Record<string, string>;
};

class MockProvider extends ethers.AbstractProvider {
  constructor(private cfg: MockConfig) {
    super();
  }
  override _detectNetwork(): Promise<ethers.Network> {
    return Promise.resolve(new ethers.Network("mock", this.cfg.chainId));
  }
  override _perform<T>(req: ethers.PerformActionRequest): Promise<T> {
    return Promise.resolve(this.dispatch(req) as T);
  }
  dispatch(req: ethers.PerformActionRequest): unknown {
    switch (req.method) {
      case "call": {
        const tx = req.transaction;
        return this.mock_call(tx.to ?? "0x", tx.data ?? "0x");
      }
      case "chainId":
        return this.cfg.chainId;
      case "getCode":
        return "0x";
      case "getBlockNumber":
        return 0;
      case "getBalance":
        return 0n;
      case "getGasPrice":
        return 0n;
      case "getPriorityFee":
        return 0n;
      case "getStorage":
        return "0x0000000000000000000000000000000000000000000000000000000000000000";
      case "estimateGas":
        return 0n;
      case "getBlock":
        return null;
      case "getTransaction":
        return null;
      case "getTransactionReceipt":
        return null;
      case "getTransactionResult":
        return "0x";
      case "getTransactionCount":
        return 0;
      case "getLogs":
        return [];
      case "broadcastTransaction":
        throw new Error("no broadcast in mock");
    }
    throw new Error("unhandled method");
  }
  mock_call(to: string, data: string): string {
    const abi = AbiCoder.defaultAbiCoder();
    const pool = this.cfg.pools.find(
      (p) => p.address.toLowerCase() === to.toLowerCase(),
    );
    if (pool) {
      if (data === SEL.tokens) {
        return abi.encode(["address[]"], [pool.tokens]);
      }
      if (data === SEL.oracle) {
        return abi.encode(["address"], [pool.oracle]);
      }
      if (data === SEL.authority) {
        return abi.encode(["address"], [pool.authority]);
      }
    }
    const symbol = this.cfg.symbols[to.toLowerCase()];
    if (symbol !== undefined && data === SEL.symbol) {
      return abi.encode(["string"], [symbol]);
    }
    throw new Error(`unhandled call: ${to} ${data}`);
  }
}

function random(): string {
  return ethers.Wallet.createRandom().address;
}

const ENV_OPTS = { permissions: { env: true } };
const CHAIN = 31337n;

function pool_name(i: number): string {
  return `P00${i}`;
}

/** Original env values captured before mock overrides, restored by teardown. */
const SAVED_ENV = new Map<string, string | undefined>();
function save_env(key: string): void {
  if (!SAVED_ENV.has(key)) {
    SAVED_ENV.set(key, Deno.env.get(key));
  }
}
function restore_env(key: string): void {
  const prev = SAVED_ENV.get(key);
  if (prev === undefined) {
    Deno.env.delete(key);
  } else {
    Deno.env.set(key, prev);
  }
  SAVED_ENV.delete(key);
}

function setup(
  cfg: MockConfig,
): MockProvider {
  cfg.pools.forEach((pool, i) => {
    const v11a = `${pool_name(i)}_ADDRESS_v11a`;
    const v11b = `${pool_name(i)}_ADDRESS_v11b`;
    save_env(v11a);
    save_env(v11b);
    Deno.env.set(v11a, pool.address);
    Deno.env.set(v11b, pool.address);
  });
  const caps = random();
  save_env("CAPS_ADDRESS_v11a");
  Deno.env.set("CAPS_ADDRESS_v11a", caps);
  cache_clear();
  discover_clear();
  return new MockProvider(cfg);
}
function teardown(cfg: MockConfig): void {
  cfg.pools.forEach((_, i) => {
    restore_env(`${pool_name(i)}_ADDRESS_v11a`);
    restore_env(`${pool_name(i)}_ADDRESS_v11b`);
  });
  restore_env("CAPS_ADDRESS_v11a");
  cache_clear();
  discover_clear();
  set_registry_reverse(new Map());
}

function default_cfg(): MockConfig {
  const pool = random();
  const wrapped_avax = random();
  const apow = random();
  const oracle = random();
  const authority = random();
  return {
    chainId: CHAIN,
    pools: [{
      address: pool,
      tokens: [wrapped_avax, apow],
      oracle,
      authority,
    }],
    symbols: {
      [wrapped_avax.toLowerCase()]: "WAVAX",
      [apow.toLowerCase()]: "APOW",
    },
  };
}

Deno.test(
  "registry: discovers tokens/oracles/ACMA with WAVAX normalization",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const provider = setup(cfg);
    try {
      const reg = await discover(provider, "v11a");
      const pool = cfg.pools[0];
      assertEquals(reg.tokens.get("AVAX"), BigInt(pool.tokens[0]));
      assertEquals(reg.tokens.get("APOW"), BigInt(pool.tokens[1]));
      assertEquals(reg.tokens.has("WAVAX"), false);
      assertEquals(reg.oracles.get("T000"), BigInt(pool.oracle));
      assertEquals(reg.acma, BigInt(pool.authority));
      assertEquals(reg.pools.get("P000"), BigInt(pool.address));
      assertEquals(typeof reg.caps, "bigint");
      // reverse map
      assertEquals(reg.byAddress.get(BigInt(pool.tokens[0])), "AVAX");
      assertEquals(reg.byAddress.get(BigInt(pool.tokens[1])), "APOW");
      assertEquals(reg.byAddress.get(BigInt(pool.oracle)), "T000");
      assertEquals(reg.byAddress.get(BigInt(pool.authority)), "ACMA");
      assertEquals(reg.byAddress.get(BigInt(pool.address)), "P000");
      assertEquals(reg.byAddress.get(reg.caps), "CAPS");
    } finally {
      teardown(cfg);
    }
  },
);

Deno.test(
  "registry: memoizes by provider, chainId, run and env",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const provider = setup(cfg);
    try {
      const first = await discover(provider, "v11a");
      const again = await discover(provider, "v11a");
      assertEquals(again, first);
      const other_provider = await discover(new MockProvider(cfg), "v11a");
      assertEquals(other_provider === first, false);
      const other_run = await discover(provider, "v11b");
      assertEquals(other_run === first, false);
    } finally {
      teardown(cfg);
    }
  },
);

Deno.test("registry: injected env source avoids Deno.env mutation", async () => {
  const cfg = default_cfg();
  const pool = cfg.pools[0];
  const caps = random();
  const env = env_from_record({
    P000_ADDRESS_v11a: pool.address,
    CAPS_ADDRESS_v11a: caps,
  });
  const provider = new MockProvider(cfg);
  const reg = await discover(provider, "v11a", { env });
  assertEquals(reg.pools.get("P000"), BigInt(pool.address));
  assertEquals(reg.oracles.get("T000"), BigInt(pool.oracle));
  assertEquals(reg.tokens.get("APOW"), BigInt(pool.tokens[1]));
  assertEquals(reg.caps, BigInt(caps));
  assertEquals(reg.byAddress.get(reg.caps), "CAPS");

  // Same provider/run, different env snapshot => separate registry entry.
  const env2 = env_from_record({
    P000_ADDRESS_v11a: pool.address,
    CAPS_ADDRESS_v11a: random(),
  });
  const reg2 = await discover(provider, "v11a", { env: env2 });
  assertEquals(reg2 === reg, false);
  assertEquals(reg2.caps === reg.caps, false);
});

Deno.test("registry: find-by accepts injected env source", () => {
  const addr = "0x0000000000000000000000000000000000000001";
  const env = env_from_record({
    P000_ADDRESS_v11c: addr,
    BOSS_ADDRESS: "0x0000000000000000000000000000000000000002",
  });
  assertEquals(address_by("P000", "v11c", env), 1n);
  assertEquals(address_by("P000", "v11a", env), undefined);
  assertEquals(prefix_by(1n, env), "P000");
});

Deno.test(
  "registry: labels per-pool caps overrides as CAPS",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const provider = setup(cfg);
    const caps_override = random();
    Deno.env.set("P001_CAPS_ADDRESS_v11a", caps_override);
    try {
      const reg = await discover(provider, "v11a");
      assertEquals(reg.byAddress.get(BigInt(caps_override)), "CAPS");
    } finally {
      Deno.env.delete("P001_CAPS_ADDRESS_v11a");
      teardown(cfg);
    }
  },
);

Deno.test(
  "registry: resolve_token maps symbol and rejects unknown",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const provider = setup(cfg);
    try {
      const reg = await discover(provider, "v11a");
      const pool = cfg.pools[0];
      assertEquals(resolve_token("AVAX", reg), BigInt(pool.tokens[0]));
      await assertRejects(
        () => Promise.resolve().then(() => resolve_token("XYZT", reg)),
        Error,
        "invalid token: XYZT",
      );
    } finally {
      teardown(cfg);
    }
  },
);

Deno.test("registry: throws when no pool resolves", ENV_OPTS, async () => {
  const cfg = default_cfg();
  const provider = setup(cfg);
  try {
    Deno.env.set(
      "P000_ADDRESS_v11a",
      "0x0000000000000000000000000000000000000000",
    );
    cache_clear();
    await assertRejects(
      () => discover(provider, "v11a"),
      Error,
      "no pool resolved",
    );
    // the underlying per-pool failure must be surfaced, not swallowed
    await assertRejects(
      () => discover(provider, "v11a"),
      Error,
      "unhandled call",
    );
  } finally {
    teardown(cfg);
  }
});

Deno.test(
  "registry: discover_pools enumerates only the named pools",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const pool2 = random();
    const token2 = random();
    const oracle2 = random();
    const authority2 = random();
    cfg.symbols[token2.toLowerCase()] = "USDC";
    cfg.pools.push({
      address: pool2,
      tokens: [token2],
      oracle: oracle2,
      authority: authority2,
    });
    const provider = setup(cfg);
    try {
      const scoped = await discover_pools(provider, "v11a", ["P001"]);
      assertEquals(scoped.pools.has("P000"), false);
      assertEquals(scoped.pools.get("P001"), BigInt(pool2));
      assertEquals(scoped.oracles.has("T000"), false);
      assertEquals(scoped.oracles.get("T001"), BigInt(oracle2));
      assertEquals(scoped.tokens.get("USDC"), BigInt(token2));
      // full discovery still finds both
      const full = await discover(provider, "v11a");
      assertEquals(full.pools.get("P000"), BigInt(cfg.pools[0].address));
      assertEquals(full.pools.get("P001"), BigInt(pool2));
    } finally {
      teardown(cfg);
    }
  },
);

Deno.test(
  "registry: enumerates pools from env and derives oracle names",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const pool2 = random();
    const token2 = random();
    const oracle2 = random();
    const authority2 = random();
    cfg.symbols[token2.toLowerCase()] = "USDC";
    cfg.pools.push({
      address: pool2,
      tokens: [token2],
      oracle: oracle2,
      authority: authority2,
    });
    const provider = setup(cfg);
    try {
      const reg = await discover(provider, "v11a");
      assertEquals(reg.pools.get("P000"), BigInt(cfg.pools[0].address));
      assertEquals(reg.pools.get("P001"), BigInt(pool2));
      assertEquals(reg.oracles.get("T000"), BigInt(cfg.pools[0].oracle));
      assertEquals(reg.oracles.get("T001"), BigInt(oracle2));
      assertEquals(reg.tokens.get("USDC"), BigInt(token2));
      assertEquals(reg.byAddress.get(BigInt(oracle2)), "T001");
    } finally {
      teardown(cfg);
    }
  },
);

Deno.test(
  "registry: symbolOf rewrites WAVAX/USDt and leaves others",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const provider = setup(cfg);
    try {
      const pool = cfg.pools[0];
      const abi = ["function symbol() view returns (string)"];
      const wavax = new ethers.Contract(pool.tokens[0], abi, provider);
      const apow = new ethers.Contract(pool.tokens[1], abi, provider);
      const wbtc_addr = random();
      cfg.symbols[wbtc_addr.toLowerCase()] = "WBTC";
      const wbtc = new ethers.Contract(wbtc_addr, abi, provider);
      const usdt_addr = random();
      cfg.symbols[usdt_addr.toLowerCase()] = "USDt";
      const usdt = new ethers.Contract(usdt_addr, abi, provider);
      const usdc_addr = random();
      cfg.symbols[usdc_addr.toLowerCase()] = "USDC";
      const usdc = new ethers.Contract(usdc_addr, abi, provider);
      assertEquals(await symbolOf(wavax), "AVAX");
      assertEquals(await symbolOf(apow), "APOW");
      assertEquals(await symbolOf(wbtc), "WBTC");
      assertEquals(await symbolOf(usdt), "USDT");
      assertEquals(await symbolOf(usdc), "USDC");
    } finally {
      teardown(cfg);
    }
  },
);

Deno.test(
  "registry: discovers USDt under the USDT label in both directions",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const usdt_addr = random();
    cfg.symbols[usdt_addr.toLowerCase()] = "USDt";
    cfg.pools[0].tokens.push(usdt_addr);
    const provider = setup(cfg);
    try {
      const reg = await discover(provider, "v11a");
      assertEquals(reg.tokens.get("USDT"), BigInt(usdt_addr));
      assertEquals(reg.tokens.has("USDt"), false);
      assertEquals(reg.byAddress.get(BigInt(usdt_addr)), "USDT");
    } finally {
      teardown(cfg);
    }
  },
);

Deno.test(
  "registry: keeps unknown W-symbols in tokens and reverse map",
  ENV_OPTS,
  async () => {
    const cfg = default_cfg();
    const wbtc_addr = random();
    cfg.symbols[wbtc_addr.toLowerCase()] = "WBTC";
    cfg.pools[0].tokens.push(wbtc_addr);
    const provider = setup(cfg);
    try {
      const reg = await discover(provider, "v11a");
      assertEquals(reg.tokens.get("WBTC"), BigInt(wbtc_addr));
      assertEquals(reg.byAddress.get(BigInt(wbtc_addr)), "WBTC");
    } finally {
      teardown(cfg);
    }
  },
);
