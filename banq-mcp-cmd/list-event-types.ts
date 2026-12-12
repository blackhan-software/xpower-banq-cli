import {
  event_catalog_entry,
  EVENT_DEFINITIONS,
} from "../contract/events/event-catalogue.ts";
import type { ToolOutput } from "./types.ts";

/**
 * `list_event_types` — static catalogue of supported historical events.
 */
export function list_event_types(): ToolOutput {
  const events = EVENT_DEFINITIONS.map(event_catalog_entry);
  return {
    text: `Supported event types: ${
      EVENT_DEFINITIONS.map((definition) => definition.type).join(", ")
    }`,
    structured: {
      count: events.length,
      events,
    },
  };
}
