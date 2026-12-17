// deno-lint-ignore-file require-await
import { ethers } from "ethers";

import type { RunVersion } from "../../arg/types.ts";
import type { Registry } from "../../env/registry.ts";
import { pool_abi, position_abi, vault_abi } from "../../contract/abi/abis.ts";
import TOKEN_ABI from "../../contract/abi/erc20-abi.json" with {
  type: "json",
};

export const CHAIN_ID = 43113;
export const RUN: RunVersion = "v11c";
export const WAD = 10n ** 18n;

export const addr = (n: bigint | number) =>
  ethers.getAddress(`0x${BigInt(n).toString(16).padStart(40, "0")}`);

export const POOL = 0x1000000000000000000000000000000000000001n;
export const TOKEN_A = 0x1000000000000000000000000000000000000002n;
export const TOKEN_B = 0x1000000000000000000000000000000000000003n;
export const S_POS_A = 0x1000000000000000000000000000000000000004n;
export const B_POS_A = 0x1000000000000000000000000000000000000005n;
export const S_POS_B = 0x1000000000000000000000000000000000000006n;
export const B_POS_B = 0x1000000000000000000000000000000000000007n;
export const VAULT_A = 0x1000000000000000000000000000000000000008n;
export const VAULT_B = 0x1000000000000000000000000000000000000009n;
export const ORACLE = 0x100000000000000000000000000000000000000an;
export const ACMA = 0x100000000000000000000000000000000000000bn;
export const FEED = 0x100000000000000000000000000000000000000cn;
export const WRAPPER_A = 0x100000000000000000000000000000000000000fn;
export const USER = 0x10000000000000000000000000000000000000e0n;

export const HEIGHT = 100;

const IFACES = new Map<string, ethers.Interface>([
  [addr(POOL), new ethers.Interface(pool_abi(RUN))],
  [addr(S_POS_A), new ethers.Interface(position_abi(RUN))],
  [addr(B_POS_A), new ethers.Interface(position_abi(RUN))],
  [addr(S_POS_B), new ethers.Interface(position_abi(RUN))],
  [addr(B_POS_B), new ethers.Interface(position_abi(RUN))],
  [addr(VAULT_A), new ethers.Interface(vault_abi(RUN))],
  [addr(VAULT_B), new ethers.Interface(vault_abi(RUN))],
  [addr(TOKEN_A), new ethers.Interface(TOKEN_ABI)],
  [addr(TOKEN_B), new ethers.Interface(TOKEN_ABI)],
  [
    addr(ORACLE),
    new ethers.Interface([
      "function getQuote(uint256 amount, address source, address target) view returns (uint256)",
      "function minQuote(uint256 amount, address source, address target) view returns (uint256)",
      "function maxQuote(uint256 amount, address source, address target) view returns (uint256)",
      "function fresh(address source, address target) view returns (bool)",
      "function stale(address source, address target) view returns (bool)",
      "function getFeed(address source, address target) view returns (address, uint40)",
      "function LIMIT_ID() view returns (uint256)",
      "function paramOf(uint256 id) view returns (uint256)",
      "function parameterOf(uint256 id) view returns (uint256)",
      "function limitedOf(bytes32 key) view returns (uint40 delta, bool pending)",
      "function refreshDifficulty() view returns (uint256)",
    ]),
  ],
  [
    addr(WRAPPER_A),
    new ethers.Interface([
      "function asset() view returns (address)",
      "function symbol() view returns (string)",
      "function decimals() view returns (uint8)",
      "function balanceOf(address) view returns (uint256)",
      "function totalAssets() view returns (uint256)",
      "function totalSupply() view returns (uint256)",
      "function convertToAssets(uint256) view returns (uint256)",
      "function convertToShares(uint256) view returns (uint256)",
    ]),
  ],
  [
    addr(FEED),
    new ethers.Interface([
      "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
      "function getQuotes(uint256 amount) view returns (uint256 bid, uint256 ask)",
      "function getCumulative() view returns (uint256 cumulative, uint256 stamp)",
    ]),
  ],
]);

function iface_for(to: string): ethers.Interface {
  const found = IFACES.get(ethers.getAddress(to));
  if (found === undefined) {
    throw new Error(`fixture: no ABI for ${to}`);
  }
  return found;
}

export type Reply = (args: ethers.Result) => unknown[];

export type Handler = (to: bigint, signature: string, reply: Reply) => void;

/**
 * JSON-RPC-free provider: decodes `eth_call` against the fixture ABIs and
 * returns ABI-encoded replies.
 */
export class FixtureProvider extends ethers.AbstractProvider {
  readonly #handlers: Map<string, Reply>;
  readonly #height: number;

  constructor(handlers: Map<string, Reply>, height = HEIGHT) {
    super(CHAIN_ID);
    this.#handlers = handlers;
    this.#height = height;
  }

  override async _detectNetwork(): Promise<ethers.Network> {
    return ethers.Network.from(CHAIN_ID);
  }

  override async _perform(): Promise<never> {
    throw new Error("fixture provider: unsupported operation");
  }

  override async call(tx: ethers.TransactionRequest): Promise<string> {
    const to = String(tx.to ?? "").toLowerCase();
    const data = String(tx.data ?? "0x");
    const iface = iface_for(to);
    const parsed = iface.parseTransaction({ data });
    if (parsed === null) {
      throw new Error(`fixture: cannot decode ${data} for ${to}`);
    }
    const reply = this.#handlers.get(`${to}:${parsed.signature}`) ??
      this.#handlers.get(parsed.signature);
    if (reply === undefined) {
      throw new Error(`fixture: no reply for ${parsed.signature} at ${to}`);
    }
    return iface.encodeFunctionResult(parsed.fragment, reply(parsed.args));
  }

  override async getBlockNumber(): Promise<number> {
    return this.#height;
  }

  override async getCode(
    _address: string,
    _blockTag?: ethers.BlockTag,
  ): Promise<string> {
    return "0x6000";
  }

  override async getLogs(_filter?: ethers.Filter): Promise<ethers.Log[]> {
    return [];
  }
}

const same = (value: unknown, expected: bigint): boolean =>
  ethers.getAddress(String(value)) === addr(expected);

const token_reply = (symbol: string) => () => [symbol];

/**
 * A single-pool test universe: two 18-decimal tokens, one oracle, one ACMA.
 */
export function fixture_handlers(): Map<string, Reply> {
  const handlers = new Map<string, Reply>();
  const add: Handler = (to, signature, reply) =>
    handlers.set(`${addr(to).toLowerCase()}:${signature}`, reply);

  add(POOL, "tokens()", () => [[addr(TOKEN_A), addr(TOKEN_B)]]);
  add(POOL, "oracle()", () => [addr(ORACLE)]);
  add(POOL, "authority()", () => [addr(ACMA)]);
  add(POOL, "capSupply(address)", (args) => [
    same(args[0], TOKEN_A) ? 1_000_000n * WAD : ethers.MaxUint256,
    0n,
  ]);
  add(POOL, "capBorrow(address)", () => [500_000n * WAD, 0n]);
  add(POOL, "supplyOf(address)", (args) => [
    addr(same(args[0], TOKEN_A) ? S_POS_A : S_POS_B),
  ]);
  add(POOL, "borrowOf(address)", (args) => [
    addr(same(args[0], TOKEN_A) ? B_POS_A : B_POS_B),
  ]);
  add(POOL, "vaultOf(address)", (args) => [
    addr(same(args[0], TOKEN_A) ? VAULT_A : VAULT_B),
  ]);
  add(POOL, "wrapperOf(address)", (args) => [
    same(args[0], TOKEN_A) ? addr(WRAPPER_A) : addr(0n),
    same(args[0], TOKEN_A) ? 60n : 0n,
  ]);
  add(POOL, "capSupplyOf(address,address)", (args) => [
    same(args[1], TOKEN_A) ? 250_000n * WAD : 400_000n * WAD,
    60n,
  ]);
  add(POOL, "capBorrowOf(address,address)", (args) => [
    same(args[1], TOKEN_A) ? 100_000n * WAD : 200_000n * WAD,
    0n,
  ]);
  add(POOL, "weightOf(address)", (args) => [
    same(args[0], TOKEN_A) ? [80n, 120n] : [180n, 100n],
  ]);
  add(POOL, "healthOf(address)", (args) => [
    same(args[0], USER) ? [900n * WAD, 1000n * WAD] : [0n, 0n],
  ]);
  add(POOL, "blockHash()", () => [`0x${"11".repeat(32)}`]);
  add(POOL, "supplyDifficultyOf(address,uint256)", (args) => [
    args[1] === 0n ? 18n : 0n,
  ]);
  add(POOL, "borrowDifficultyOf(address,uint256)", () => [18n]);
  add(POOL, "liquidateDifficultyOf(uint8)", () => [18n]);

  for (
    const [position, symbol] of [
      [S_POS_A, "sAPOW:XPOW"],
      [S_POS_B, "sXPOW:APOW"],
      [B_POS_A, "bAPOW:XPOW"],
      [B_POS_B, "bXPOW:APOW"],
    ] as const
  ) {
    add(position, "symbol()", token_reply(symbol));
    add(position, "decimals()", () => [18n]);
    add(
      position,
      "model()",
      () => [[0n, WAD / 10n, WAD / 10n, 9n * WAD / 10n]],
    );
    add(position, "balanceOf(address)", (args) => [
      same(args[0], USER) ? 100n * WAD : 0n,
    ]);
    const is_supply = position === S_POS_A || position === S_POS_B;
    add(position, "totalOf(address)", (args) => [
      same(args[0], USER) ? (is_supply ? 110n * WAD : 120n * WAD) : 0n,
    ]);
    add(position, "lockDepthOf(address)", () => [10n * WAD, 0n]);
    add(position, "lockStateAt(address,uint40)", (args) => {
      if (same(args[0], 0n)) {
        return is_supply
          ? [300n * WAD, 200n * WAD, 50n * WAD]
          : [400n * WAD, 250n * WAD, 75n * WAD];
      }
      return same(args[0], USER)
        ? (is_supply ? [20n * WAD, 10n * WAD, 0n] : [30n * WAD, 5n * WAD, 0n])
        : [0n, 0n, 0n];
    });
    add(position, "paramOf(uint256)", (args) => [
      args[0] === 0x20n ? WAD / 10n : WAD / 5n,
    ]);
    add(position, "parameterOf(uint256)", (args) => [
      args[0] === 0x20n ? WAD / 10n : WAD / 5n,
    ]);
    add(
      position,
      "totalSupply()",
      () => [
        position === S_POS_A || position === S_POS_B
          ? 1_000n * WAD
          : 500n * WAD,
      ],
    );
  }

  for (
    const [vault, asset, symbol] of [
      [VAULT_A, TOKEN_A, "vAPOW"],
      [VAULT_B, TOKEN_B, "vXPOW"],
    ] as const
  ) {
    add(vault, "util()", () => [WAD / 2n]);
    // Intentionally differs from supply position totalSupply (1,000) so
    // market accounting tests catch using idle vault assets as used_supply.
    add(vault, "totalAssets()", () => [600n * WAD]);
    add(vault, "asset()", () => [addr(asset)]);
    add(vault, "symbol()", token_reply(symbol));
    add(vault, "decimals()", () => [27n]);
    add(vault, "totalSupply()", () => [500n * 10n ** 27n]);
    add(vault, "convertToAssets(uint256)", (args) => [args[0] / 10n ** 9n]);
    add(vault, "convertToShares(uint256)", (args) => [args[0] * 10n ** 9n]);
    add(vault, "fee()", () => [[
      WAD / 1_000n,
      addr(USER),
      WAD / 500n,
      addr(USER),
      WAD / 2n,
    ]]);
    add(vault, "pol()", () => [5n * WAD]);
    add(vault, "polFetchable()", () => [2n * WAD]);
    add(vault, "polFetched()", () => [1n * WAD]);
  }

  add(WRAPPER_A, "asset()", () => [addr(S_POS_A)]);
  add(WRAPPER_A, "symbol()", token_reply("wsAPOW:XPOW"));
  add(WRAPPER_A, "decimals()", () => [18n]);
  add(WRAPPER_A, "balanceOf(address)", (args) => [
    same(args[0], USER) ? 4n * WAD : 0n,
  ]);
  add(WRAPPER_A, "totalAssets()", () => [50n * WAD]);
  add(WRAPPER_A, "totalSupply()", () => [60n * WAD]);
  add(WRAPPER_A, "convertToAssets(uint256)", (args) => [args[0]]);
  add(WRAPPER_A, "convertToShares(uint256)", (args) => [args[0]]);

  add(TOKEN_A, "symbol()", token_reply("APOW"));
  add(TOKEN_B, "symbol()", token_reply("XPOW"));
  for (const token of [TOKEN_A, TOKEN_B]) {
    add(token, "decimals()", () => [18n]);
    add(token, "totalSupply()", () => [1_000_000n * WAD]);
  }

  add(ORACLE, "getQuote(uint256,address,address)", () => [2n * WAD]);
  add(ORACLE, "minQuote(uint256,address,address)", () => [19n * WAD / 10n]);
  add(ORACLE, "maxQuote(uint256,address,address)", () => [21n * WAD / 10n]);
  add(ORACLE, "fresh(address,address)", () => [true]);
  add(ORACLE, "stale(address,address)", () => [false]);
  add(ORACLE, "getFeed(address,address)", () => [addr(FEED), 0n]);
  add(ORACLE, "LIMIT_ID()", () => [8n]);
  add(ORACLE, "paramOf(uint256)", (args) => [args[0] === 8n ? 3_600n : 0n]);
  add(ORACLE, "parameterOf(uint256)", (args) => [args[0] === 8n ? 3_600n : 0n]);
  add(ORACLE, "limitedOf(bytes32)", () => [0n, false]);
  add(ORACLE, "refreshDifficulty()", () => [12n]);

  add(FEED, "latestRoundData()", () => [
    1n,
    2n * WAD / 10n,
    0n,
    BigInt(Math.floor(Date.now() / 1000)),
    1n,
  ]);
  add(FEED, "getQuotes(uint256)", () => [
    195n * WAD / 100n,
    205n * WAD / 100n,
  ]);
  add(FEED, "getCumulative()", () => [
    1n,
    BigInt(Math.floor(Date.now() / 1000) - 60),
  ]);

  return handlers;
}

/**
 * @returns the discovered registry for the fixture universe
 */
export function fixture_registry(): Registry {
  const byAddress = new Map<bigint, string>([
    [POOL, "P000"],
    [TOKEN_A, "APOW"],
    [TOKEN_B, "XPOW"],
    [ORACLE, "T000"],
    [ACMA, "ACMA"],
  ]);
  return {
    tokens: new Map([["APOW", TOKEN_A], ["XPOW", TOKEN_B]]),
    byAddress,
    oracles: new Map([["T000", ORACLE]]),
    acma: ACMA,
    pools: new Map([["P000", POOL]]),
    caps: 0x100000000000000000000000000000000000000dn,
  };
}
