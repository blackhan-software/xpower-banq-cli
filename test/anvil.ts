import { AbiCoder, ethers, solidityPackedKeccak256 } from "ethers";
import { discover, resolve_token } from "../env/registry.ts";
import { addressOf } from "../function/address.ts";
import { sleep } from "../function/sleep.ts";
import type { RunVersion } from "../arg/types.ts";
import type { BanqArgs } from "../banq-cli/cli-args.ts";
import { parseProviderUrls } from "../arg/opt-provider-url.ts";

/** Anvil default mnemonic account #0 */
const ACCOUNT_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ACCOUNT_ADDR = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

/** Anvil default mnemonic account #1 */
const ACCOUNT1_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const ACCOUNT1_ADDR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

/** Public Fuji endpoints used when no PROVIDER_URL is configured. */
const DEFAULT_FORK_URLS = [
  "https://avalanche-fuji-c-chain-rpc.publicnode.com",
  "https://api.avax-test.network/ext/bc/C/rpc",
];
const READY_TIMEOUT_MS = 15_000;
const READY_POLL_MS = 100;

/**
 * Check if Anvil (from Foundry) is available on the system.
 */
export const ANVIL_AVAILABLE: boolean = await (async () => {
  try {
    const cmd = new Deno.Command("anvil", {
      args: ["--version"],
      stdout: "piped",
      stderr: "piped",
    });
    const { success } = await cmd.output();
    return success;
  } catch {
    return false;
  }
})();

export type AnvilInstance = {
  url: string;
  stop: () => void;
  accounts: { key: string; address: string }[];
  makeArgs: (overrides?: Record<string, unknown>) => BanqArgs;
  fundToken: (symbol: string, account: string, amount: bigint) => Promise<void>;
  rpc: (method: string, params?: unknown[]) => Promise<unknown>;
};

function fork_urls(): string[] {
  const override = Deno.env.get("ANVIL_FORK_URL");
  const raw = override ?? Deno.env.get("PROVIDER_URL");
  if (raw === undefined || raw.trim() === "") {
    return [...DEFAULT_FORK_URLS];
  }
  try {
    return parseProviderUrls(raw);
  } catch (e) {
    throw new Error(
      `invalid fork URL configuration: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
}

async function healthy_fork_urls(urls: string[]): Promise<string[]> {
  const healthy: string[] = [];
  for (const candidate of urls) {
    if (!candidate.startsWith("http://") && !candidate.startsWith("https://")) {
      healthy.push(candidate);
      continue;
    }
    try {
      const res = await fetch(candidate, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "eth_chainId",
          params: [],
          id: 1,
        }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) continue;
      const json = await res.json();
      if (typeof json.result === "string") healthy.push(candidate);
    } catch {
      // unhealthy endpoint, try the next one
    }
  }
  if (healthy.length === 0) {
    throw new Error(
      `no healthy fork RPC endpoint: ${urls.join(", ")}`,
    );
  }
  return healthy;
}

type LaunchedAnvil = { url: string; stop: () => void };

/**
 * Spawn one Anvil instance forking a single RPC endpoint.
 */
async function launch_anvil(
  fork_url: string,
  port: number,
): Promise<LaunchedAnvil> {
  const url = `http://127.0.0.1:${port}`;
  const cmd = new Deno.Command("anvil", {
    args: [
      "--fork-url",
      fork_url,
      "--port",
      `${port}`,
      "--silent",
      "--no-fork-node-info",
      "--retries",
      "3",
      "--timeout",
      "15000",
      "--fork-retry-backoff",
      "500",
    ],
    stdout: "piped",
    stderr: "piped",
  });
  const child = cmd.spawn();

  const exit_state: { status: Deno.CommandStatus | null } = { status: null };
  void child.status.then((status) => {
    exit_state.status = status;
  });

  const decoder = new TextDecoder();
  let stderr_text = "";
  const stderr_drain = (async () => {
    const reader = child.stderr.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        stderr_text += decoder.decode(value, { stream: true });
      }
    } catch {
      // stream closed during teardown
    }
  })();
  const stdout_drain = (async () => {
    const reader = child.stdout.getReader();
    try {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    } catch {
      // stream closed during teardown
    }
  })();

  const stop = () => {
    try {
      child.kill("SIGTERM");
    } catch {
      // already stopped
    }
  };

  const ready_deadline = Date.now() + READY_TIMEOUT_MS;
  let ready = false;
  while (Date.now() < ready_deadline) {
    if (exit_state.status !== null) {
      await Promise.all([stderr_drain, stdout_drain]);
      const details = stderr_text.trim();
      throw new Error(
        `anvil exited before becoming ready (code ${exit_state.status.code}, signal ${exit_state.status.signal})` +
          (details === "" ? "" : `:\n${details}`),
      );
    }
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "eth_blockNumber",
          params: [],
          id: 1,
        }),
        signal: AbortSignal.timeout(1_000),
      });
      const json = await res.json();
      if (json.result) {
        ready = true;
        break;
      }
    } catch {
      // not ready yet
    }
    await sleep(READY_POLL_MS);
  }
  if (!ready) {
    stop();
    await Promise.race([stderr_drain, sleep(500)]);
    const details = stderr_text.trim();
    throw new Error(
      `anvil did not become ready within ${READY_TIMEOUT_MS}ms` +
        (details === "" ? "" : `:\n${details}`),
    );
  }

  return { url, stop };
}

/**
 * Spawn an Anvil instance forking the configured RPC endpoint(s).
 * Tries healthy endpoints one at a time so a rate-limited endpoint does not
 * poison round-robin requests and the next endpoint can be used as fallback.
 * Returns helpers for test setup/teardown.
 */
export async function startAnvil(): Promise<AnvilInstance> {
  const urls = await healthy_fork_urls(fork_urls());
  const failures: string[] = [];
  let launched: LaunchedAnvil | null = null;
  for (const fork_url of urls) {
    const port = 10000 + Math.floor(Math.random() * 50000);
    try {
      launched = await launch_anvil(fork_url, port);
      break;
    } catch (e) {
      failures.push(
        `${fork_url}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  if (launched === null) {
    throw new Error(`anvil failed to start:\n${failures.join("\n")}`);
  }
  const { url, stop } = launched;

  const rpc = async (
    method: string,
    params: unknown[] = [],
  ): Promise<unknown> => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
    });
    const json = await res.json();
    if (json.error) throw new Error(`RPC ${method}: ${json.error.message}`);
    return json.result;
  };

  const accounts = [
    { key: ACCOUNT_KEY, address: ACCOUNT_ADDR },
    { key: ACCOUNT1_KEY, address: ACCOUNT1_ADDR },
  ];

  const contractRun = (Deno.env.get("CONTRACT_RUN") ?? "v12a") as RunVersion;

  const makeArgs = (overrides?: Record<string, unknown>): BanqArgs => {
    return {
      broadcast: true,
      pool: "P000",
      provider_url: url,
      private_key: ACCOUNT_KEY,
      rest: [],
      ...overrides,
    } as unknown as BanqArgs;
  };

  /**
   * Fund an account with ERC20 tokens via anvil_setStorageAt.
   * Probes storage slots 0-10 to find the _balances mapping.
   */
  const fundToken = async (
    symbol: string,
    account: string,
    amount: bigint,
  ): Promise<void> => {
    const provider = new ethers.JsonRpcProvider(url);
    try {
      const reg = await discover(provider, contractRun);
      const tokenAddr = resolve_token(symbol.toUpperCase(), reg);
      const tokenHex = addressOf(tokenAddr);
      const paddedAccount = AbiCoder.defaultAbiCoder()
        .encode(["address"], [account]);
      const value = AbiCoder.defaultAbiCoder()
        .encode(["uint256"], [amount]);

      // Probe slots 0-10 for _balances mapping
      for (let slot = 0; slot <= 10; slot++) {
        const storageSlot = solidityPackedKeccak256(
          ["bytes32", "uint256"],
          [paddedAccount, slot],
        );
        await rpc("anvil_setStorageAt", [tokenHex, storageSlot, value]);

        // Verify it worked by checking balanceOf
        const token = new ethers.Contract(tokenHex, [
          "function balanceOf(address) view returns (uint256)",
        ], provider);
        const balance: bigint = await token.balanceOf(account);
        if (balance === amount) return;
      }
    } finally {
      provider.destroy();
    }
    throw new Error(
      `Could not set balance for ${symbol} — no matching storage slot found`,
    );
  };

  return { url, stop, accounts, makeArgs, fundToken, rpc };
}
