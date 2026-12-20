import { ArgumentError } from "../arg/types.ts";
import { parseArgs } from "../function/parse-args.ts";

export type IdxMode = "supply" | "borrow";

export type IdxArgs = {
  command?: string;
  rest: string[];
  mainnet: boolean;
  testnet: boolean;
  network?: string;
  rpc: string[];
  run?: string;
  json: boolean;
  help: boolean;
  version: boolean;
  list_commands: boolean;
  pool?: string;
  acma?: string;
  token?: string;
  address?: string;
  user?: string;
  mode?: IdxMode;
  wrapped: boolean;
  from_block?: number;
  to_block?: number;
  max_blocks?: number;
  no_cache: boolean;
  from?: string;
  to?: string;
  type: string[];
  order?: "asc" | "desc";
  limit?: number;
  page?: number;
  timeout?: number;
};

const OPTIONS = {
  boolean: [
    "mainnet",
    "testnet",
    "json",
    "help",
    "version",
    "list_commands",
    "wrapped",
    "no_cache",
  ],
  string: [
    "network",
    "run",
    "pool",
    "acma",
    "token",
    "address",
    "user",
    "mode",
    "from_block",
    "to_block",
    "max_blocks",
    "from",
    "to",
    "order",
    "limit",
    "page",
    "timeout",
  ],
  collect: ["rpc", "type"],
  alias: {
    h: "help",
    v: "version",
    j: "json",
    V: "run",
    r: "rpc",
    n: "limit",
    p: "pool",
    M: "mode",
    "list-commands": "list_commands",
    "no-cache": "no_cache",
    "from-block": "from_block",
    "to-block": "to_block",
    "max-blocks": "max_blocks",
  },
  default: {
    mainnet: false,
    testnet: false,
    json: false,
    help: false,
    version: false,
    list_commands: false,
    wrapped: false,
    no_cache: false,
  },
};

function optional_int(
  value: unknown,
  name: string,
  min: number,
): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new ArgumentError(`invalid ${name}: ${value}`);
  }
  return parsed;
}

function optional_string(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return String(value);
}

function parse_types(value: unknown): string[] {
  if (value === undefined) return [];
  const raw = Array.isArray(value) ? value : [value];
  return [
    ...new Set(
      raw.flatMap((item) => String(item).split(","))
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ];
}

export function parse(argv: string[]): IdxArgs {
  const { _, ...raw } = parseArgs(argv, OPTIONS) as Record<string, unknown> & {
    _: (string | number)[];
  };
  const rest = _.map((value) => String(value));
  const [command, ...command_rest] = rest;
  const mode = optional_string(raw.mode);
  if (mode !== undefined && mode !== "supply" && mode !== "borrow") {
    throw new ArgumentError(`invalid mode: ${mode}`);
  }
  const order = optional_string(raw.order);
  if (order !== undefined && order !== "asc" && order !== "desc") {
    throw new ArgumentError(`invalid order: ${order}`);
  }
  const rpc = raw.rpc === undefined
    ? []
    : (Array.isArray(raw.rpc) ? raw.rpc : [raw.rpc]).map((item) =>
      String(item)
    );
  return {
    command,
    rest: command_rest,
    mainnet: raw.mainnet === true,
    testnet: raw.testnet === true,
    network: optional_string(raw.network),
    rpc,
    run: optional_string(raw.run),
    json: raw.json === true,
    help: raw.help === true,
    version: raw.version === true,
    list_commands: raw.list_commands === true,
    pool: optional_string(raw.pool),
    acma: optional_string(raw.acma),
    token: optional_string(raw.token),
    address: optional_string(raw.address),
    user: optional_string(raw.user),
    mode: mode as IdxMode | undefined,
    wrapped: raw.wrapped === true,
    from_block: optional_int(raw.from_block, "from-block", 0),
    to_block: optional_int(raw.to_block, "to-block", 0),
    max_blocks: optional_int(raw.max_blocks, "max-blocks", 1),
    no_cache: raw.no_cache === true,
    from: optional_string(raw.from),
    to: optional_string(raw.to),
    type: parse_types(raw.type),
    order: order as "asc" | "desc" | undefined,
    limit: optional_int(raw.limit, "limit", 1),
    page: optional_int(raw.page, "page", 1),
    timeout: optional_int(raw.timeout, "timeout", 1),
  };
}
