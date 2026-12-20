import { assertEquals } from "@std/assert";

import {
  render_get_caps,
  render_get_events,
  render_get_health,
  render_get_holders,
  render_get_oracle,
  render_get_pool,
  render_get_pool_config,
  render_get_position,
  render_get_pow_difficulty,
  render_get_rates,
  render_get_vault,
  render_list_event_types,
  render_list_pools,
  render_list_roles,
  render_list_roles_not_ready,
  render_list_roles_outside,
} from "./summary.ts";

Deno.test("summary: list_pools", () => {
  assertEquals(
    render_list_pools({
      block_number: 42,
      pools: [{ pool: "P000" }, { pool: "P001" }],
    }),
    "2 pool(s) at block 42: P000, P001",
  );
});

Deno.test("summary: get_pool / get_pool_config", () => {
  const data = {
    pool: { name: "P000" },
    tokens: [{}, {}],
    oracle: { name: "T000" },
    block_number: 42,
  };
  assertEquals(
    render_get_pool(data),
    "Pool P000: 2 token(s), oracle T000, block 42",
  );
  assertEquals(
    render_get_pool_config(data),
    "Pool P000: config for 2 token(s), oracle T000, block 42",
  );
});

Deno.test("summary: get_position", () => {
  assertEquals(
    render_get_position({
      user: "0xabc",
      pools: [{ tokens: [{}, {}] }, { tokens: [{}] }],
      block_number: 42,
    }),
    "3 position(s) for 0xabc across 2 pool(s) at block 42",
  );
});

Deno.test("summary: get_health healthy and unhealthy", () => {
  const healthy = {
    user: "0xabc",
    block_number: 42,
    pools: [
      { pool: "P000", health: { healthy: true } },
      { pool: "P001", health: { healthy: true } },
    ],
  };
  assertEquals(
    render_get_health(healthy),
    "0xabc is healthy in all 2 pool(s) at block 42",
  );
  assertEquals(
    render_get_health({
      user: "0xabc",
      block_number: 42,
      pools: [
        { pool: "P000", health: { healthy: true } },
        { pool: "P001", health: { healthy: false } },
      ],
    }),
    "0xabc is unhealthy in P001 at block 42",
  );
});

Deno.test("summary: get_holders routescan branches", () => {
  assertEquals(
    render_get_holders({
      pool: "P000",
      token: "APOW",
      mode: "supply",
      wrapped: false,
      source: "routescan",
      status: "ready",
      cached: false,
      has_more: true,
      holders: [{}, {}],
      wrapper: null,
    }),
    "2 supply holder(s) for APOW in P000 (fresh, more available)",
  );
  assertEquals(
    render_get_holders({
      pool: "P000",
      token: "APOW",
      mode: "supply",
      wrapped: true,
      source: "routescan",
      status: "ready",
      cached: true,
      has_more: false,
      holders: [{}],
      wrapper: { symbol: "wAPOW" },
    }),
    "1 wrapped supply holder(s) for wAPOW (APOW) in P000 (cached)",
  );
});

Deno.test("summary: get_holders rpc fallback branches", () => {
  assertEquals(
    render_get_holders({
      pool: "P000",
      token: "APOW",
      mode: "borrow",
      wrapped: false,
      source: "rpc",
      fallback: true,
      status: "indexing",
      cached: false,
      has_more: false,
      phase: "logs",
      holders: null,
      wrapper: null,
      explorer_error: { reason: "timeout" },
      last_error: null,
    }),
    "Routescan failed (timeout); RPC holder index is warming up (logs) for APOW in P000; retry shortly",
  );
  assertEquals(
    render_get_holders({
      pool: "P000",
      token: "APOW",
      mode: "supply",
      wrapped: true,
      source: "rpc",
      fallback: false,
      status: "stale",
      cached: true,
      has_more: true,
      stale: true,
      phase: "ready",
      holders: [{}],
      wrapper: { symbol: "wAPOW" },
      last_error: { reason: "timeout" },
    }),
    "1 wrapped supply holder(s) for wAPOW (APOW) in P000 (rpc index, stale, more available)",
  );
  assertEquals(
    render_get_holders({
      pool: "P000",
      token: "APOW",
      mode: "supply",
      wrapped: false,
      source: "rpc",
      fallback: false,
      status: "error",
      cached: false,
      has_more: false,
      phase: null,
      holders: null,
      wrapper: null,
      last_error: { reason: "timeout" },
    }),
    "RPC holder index is unavailable for APOW in P000; retry the request to resume from its saved cursor",
  );
});

Deno.test("summary: get_rates", () => {
  const data = {
    block_number: 42,
    pools: [{ tokens: [{}, {}] }, { tokens: [{}] }],
  };
  assertEquals(
    render_get_rates(data, {}),
    "Rates for 3 token market(s) across 2 pool(s) at block 42",
  );
  assertEquals(
    render_get_rates(data, { token: "apow" }),
    "Rates for APOW across 2 pool(s) at block 42",
  );
});

Deno.test("summary: get_caps", () => {
  assertEquals(
    render_get_caps({ user: null, block_number: 42, pools: [{}, {}] }),
    "Caps for 2 pool(s) at block 42",
  );
  assertEquals(
    render_get_caps({ user: "0xabc", block_number: 42, pools: [{}] }),
    "Caps for 1 pool(s) for 0xabc at block 42",
  );
});

Deno.test("summary: get_oracle", () => {
  assertEquals(
    render_get_oracle({
      pool: { name: "P000" },
      oracle: { name: "T000" },
      fresh: true,
      stale: false,
      partial: false,
      block_number: 42,
    }),
    "Oracle T000 for P000: fresh=true stale=false at block 42",
  );
  assertEquals(
    render_get_oracle({
      pool: { name: "P000" },
      oracle: { name: "T000" },
      fresh: null,
      stale: null,
      partial: true,
      block_number: 42,
    }),
    "Oracle T000 for P000: fresh=null stale=null (partial) at block 42",
  );
});

Deno.test("summary: get_pow_difficulty", () => {
  assertEquals(
    render_get_pow_difficulty({
      mode: "liquidate",
      pool: { name: "P000" },
      partial_exp: 3,
      difficulty: "12",
      block_number: 42,
    }),
    "Liquidation PoW difficulty in P000 at partial_exp=3 is 12 (block 42)",
  );
  assertEquals(
    render_get_pow_difficulty({
      mode: "supply",
      pool: { name: "P000" },
      tokens: [{}, {}],
      block_number: 42,
    }),
    "supply PoW difficulty in P000 for 2 token(s) at block 42",
  );
});

Deno.test("summary: list_roles branches", () => {
  assertEquals(
    render_list_roles_not_ready({
      acma: "0xabc",
      status: "indexing",
      scope: "all pools",
    }),
    "ACMA 0xabc: role index is not ready (indexing) for all pools; retry shortly",
  );
  assertEquals(
    render_list_roles_outside({
      acma: "0xabc",
      want_from: 200,
      want_to: 300,
      coverage_from: 0,
      coverage_to: 100,
      scope: "P000",
    }),
    "ACMA 0xabc: requested range 200..300 is outside indexed coverage 0..100 for P000",
  );
  assertEquals(
    render_list_roles({
      acma: "0xabc",
      role_count: 2,
      target_count: 3,
      scope: "all pools",
      covered_from: 0,
      covered_to: 100,
      partial: false,
      reason: null,
      deploy: 1,
      coverage_from: 0,
      coverage_to: 100,
    }),
    "ACMA 0xabc: 2 role(s), 3 target(s) for all pools over blocks 0..100",
  );
  assertEquals(
    render_list_roles({
      acma: "0xabc",
      role_count: 2,
      target_count: 3,
      scope: "all pools",
      covered_from: 0,
      covered_to: 100,
      partial: true,
      reason: "deploy_block_unknown",
      deploy: null,
      coverage_from: 0,
      coverage_to: 100,
    }),
    "ACMA 0xabc: 2 role(s), 3 target(s) for all pools over blocks 0..100 (partial; reason=deploy_block_unknown; deploy=unknown; indexed=0..100)",
  );
});

Deno.test("summary: get_events branches", () => {
  assertEquals(
    render_get_events({
      query: { range_defaulted: false },
      events: [],
      scan: { complete: true, decode_failures: 0 },
    }),
    "No matching events.",
  );
  assertEquals(
    render_get_events({
      query: { range_defaulted: true },
      events: [],
      scan: { complete: false, decode_failures: 0 },
    }),
    "No matching events in the scanned portion within the default last 7 days; continue with next_cursor.",
  );
  assertEquals(
    render_get_events({
      query: { range_defaulted: false },
      events: [{}],
      scan: { complete: false, decode_failures: 2 },
    }),
    "Returned 1 event. More history remains; use next_cursor. 2 matched logs could not be decoded.",
  );
  assertEquals(
    render_get_events({
      query: { range_defaulted: true },
      events: [{}, {}],
      scan: { complete: true, decode_failures: 0 },
    }),
    "Returned 2 events within the default last 7 days. Older history requires an explicit from or from_block.",
  );
  assertEquals(
    render_get_events({
      query: { range_defaulted: false },
      events: [{}],
      scan: { complete: true, decode_failures: 1 },
    }),
    "Returned 1 event. 1 matched log could not be decoded.",
  );
});

Deno.test("summary: get_vault and list_event_types", () => {
  assertEquals(
    render_get_vault({
      block_number: 42,
      pools: [{ tokens: [{}, {}] }, { tokens: [{}] }],
    }),
    "Vaults for 3 token(s) across 2 pool(s) at block 42",
  );
  assertEquals(
    render_list_event_types({
      events: [{ type: "pool.supply" }, { type: "x" }],
    }),
    "Supported event types: pool.supply, x",
  );
});
