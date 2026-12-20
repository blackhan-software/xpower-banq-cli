import { ethers } from "ethers";

import type { RunVersion } from "../../arg/types.ts";
import {
  EVENT_TYPES,
  is_event_type,
} from "../../contract/events/event-catalogue.ts";
import { RUN_VERSIONS } from "../../contract/version.ts";
import { ADDRESS_RX, POOL_NAME_RX } from "../../function/validation.ts";
import { IndexError } from "../engine/error.ts";

export const CURSOR_VERSION = 1;
export const MAX_CURSOR_CHARS = 4_096;

export type EventOrder = "asc" | "desc";

export type NormalizedEventQuery = {
  types: string[];
  pool?: string;
  token?: string;
  user?: string;
  run?: RunVersion;
  from_block: number;
  to_block: number;
  order: EventOrder;
  limit: number;
  range_defaulted: boolean;
};

export type CursorAnchor = {
  block: number;
  hash: string;
};

export type EventCursorPayload = {
  v: typeof CURSOR_VERSION;
  chain_id: number;
  query: NormalizedEventQuery;
  anchor: CursorAnchor;
  position: {
    block: number;
    after_log?: number;
  };
};

function encode_bytes(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(
    /=+$/,
    "",
  );
}

function decode_bytes(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - text.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function checksum(text: string): string {
  return ethers.keccak256(ethers.toUtf8Bytes(text)).slice(2, 18);
}

export function encode_cursor(payload: EventCursorPayload): string {
  const json = JSON.stringify(payload);
  const body = encode_bytes(new TextEncoder().encode(json));
  const token = `e1.${body}.${checksum(json)}`;
  if (token.length > MAX_CURSOR_CHARS) {
    throw new IndexError(
      "invalid_argument",
      "event cursor exceeds the size limit; narrow the query",
    );
  }
  return token;
}

function is_object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function is_block(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function validate_query(value: unknown): NormalizedEventQuery {
  if (!is_object(value)) throw cursor_error("query is missing");
  const types = value.types;
  if (
    !Array.isArray(types) || types.length === 0 ||
    !types.every((t) => typeof t === "string" && is_event_type(t))
  ) {
    throw cursor_error("query types are invalid");
  }
  const order = value.order;
  if (order !== "asc" && order !== "desc") {
    throw cursor_error("query order is invalid");
  }
  const run = value.run;
  if (
    run !== undefined &&
    (typeof run !== "string" ||
      !RUN_VERSIONS.includes(run as RunVersion))
  ) {
    throw cursor_error("query run is invalid");
  }
  const limit = value.limit;
  if (
    typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 ||
    limit > 100
  ) {
    throw cursor_error("query limit is invalid");
  }
  if (!is_block(value.from_block) || !is_block(value.to_block)) {
    throw cursor_error("query block range is invalid");
  }
  if ((value.from_block as number) > (value.to_block as number)) {
    throw cursor_error("query block range is reversed");
  }
  const optional_text = (key: string): string | undefined => {
    const item = value[key];
    if (item === undefined) return undefined;
    if (typeof item !== "string" || item.length === 0 || item.length > 128) {
      throw cursor_error(`query ${key} is invalid`);
    }
    return item;
  };
  const pool = optional_text("pool");
  if (pool !== undefined && !POOL_NAME_RX.test(pool)) {
    throw cursor_error("query pool is invalid");
  }
  const token = optional_text("token");
  if (token !== undefined && !ADDRESS_RX.test(token)) {
    throw cursor_error("query token is invalid");
  }
  const user = optional_text("user");
  if (user !== undefined && !ADDRESS_RX.test(user)) {
    throw cursor_error("query user is invalid");
  }
  return {
    types: [...new Set(types as string[])],
    pool,
    token,
    user,
    run: run as RunVersion | undefined,
    from_block: value.from_block as number,
    to_block: value.to_block as number,
    order,
    limit,
    range_defaulted: value.range_defaulted === true,
  };
}

function cursor_error(message: string): IndexError {
  return new IndexError("invalid_cursor", message);
}

export function decode_cursor(
  token: string,
  chain_id: number,
): EventCursorPayload {
  if (token.length === 0 || token.length > MAX_CURSOR_CHARS) {
    throw cursor_error("cursor is empty or too large");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "e1") {
    throw cursor_error("cursor format is invalid");
  }
  let json: string;
  try {
    json = new TextDecoder().decode(decode_bytes(parts[1]));
  } catch {
    throw cursor_error("cursor encoding is invalid");
  }
  if (checksum(json) !== parts[2]) {
    throw cursor_error("cursor checksum does not match");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw cursor_error("cursor payload is not valid JSON");
  }
  if (!is_object(raw) || raw.v !== CURSOR_VERSION) {
    throw cursor_error("cursor version is not supported");
  }
  if (raw.chain_id !== chain_id) {
    throw cursor_error(
      `cursor belongs to chain ${String(raw.chain_id)}, not ${chain_id}`,
    );
  }
  const query = validate_query(raw.query);
  const anchor = raw.anchor;
  if (
    !is_object(anchor) || !is_block(anchor.block) ||
    typeof anchor.hash !== "string" ||
    !/^0x[0-9a-fA-F]{64}$/.test(anchor.hash)
  ) {
    throw cursor_error("cursor anchor is invalid");
  }
  if (anchor.block !== query.to_block) {
    throw cursor_error("cursor anchor is outside the query range");
  }
  const position = raw.position;
  if (!is_object(position) || !is_block(position.block)) {
    throw cursor_error("cursor position is invalid");
  }
  const after_log = position.after_log;
  if (
    after_log !== undefined &&
    (typeof after_log !== "number" || !Number.isInteger(after_log) ||
      after_log < 0)
  ) {
    throw cursor_error("cursor log position is invalid");
  }
  if (
    position.block < query.from_block || position.block > query.to_block
  ) {
    throw cursor_error("cursor position is outside the query range");
  }
  return {
    v: CURSOR_VERSION,
    chain_id,
    query,
    anchor: { block: anchor.block, hash: anchor.hash },
    position: {
      block: position.block,
      after_log: after_log as number | undefined,
    },
  };
}

export function default_query(): Pick<
  NormalizedEventQuery,
  "types" | "order" | "limit"
> {
  return { types: [...EVENT_TYPES], order: "desc", limit: 25 };
}
