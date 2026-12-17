import { assertEquals } from "@std/assert";
import { EVENT_DEFINITIONS } from "../contract/events/event-catalogue.ts";
import { list_event_types } from "./list-event-types.ts";

Deno.test("list_event_types: reports catalogue count, types and fields", () => {
  const output = list_event_types();
  const structured = output.structured as {
    count: number;
    events: Array<{ type: string; family: string }>;
  };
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
  assertEquals(output.text.startsWith("Supported event types: "), true);
  assertEquals(output.text.includes("pool.supply"), true);
});
