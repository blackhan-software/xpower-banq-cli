import { assertEquals } from "@std/assert";
import { EVENT_DEFINITIONS } from "../contract/events/event-catalogue.ts";
import { list_event_types, list_event_types_tool } from "./list-event-types.ts";

Deno.test("list_event_types: reports catalogue count, types and fields", () => {
  const structured = list_event_types();
  assertEquals(structured.count, EVENT_DEFINITIONS.length);
  assertEquals(structured.events.length, EVENT_DEFINITIONS.length);
  assertEquals(
    structured.events.some((event) => event.type === "pool.supply"),
    true,
  );
  assertEquals(
    structured.events.some((event) => event.family === "wrapper"),
    true,
  );
  const text = list_event_types_tool.render(structured, {});
  assertEquals(text.startsWith("Supported event types: "), true);
  assertEquals(text.includes("pool.supply"), true);
});
