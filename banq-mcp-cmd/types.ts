import type { McpContext } from "../banq-mcp/mcp-context.ts";
export type { McpContext };
import type { ToolOutput } from "./tool/schema.ts";
export type { ToolOutput };

export type PoolRef = { name: string; address: bigint };

export type Amount = { raw: string; value: string };

export type Cap = {
  raw: string;
  value: string | null;
  unlimited: boolean;
  delta_s: number;
};

export type Headroom = {
  raw: string | null;
  value: string | null;
  reason?: string | null;
};

export type TokenMarket = {
  symbol: string;
  address: string;
  decimals: number;
  cap_supply: Cap;
  cap_borrow: Cap;
  used_supply: Amount;
  used_borrow: Amount;
  utilization: Amount;
  rate: {
    supply: string;
    borrow: string;
    spread: string;
    model: {
      base: string;
      rate: string;
      spread: string;
      util_optimal: string;
    };
  };
};
