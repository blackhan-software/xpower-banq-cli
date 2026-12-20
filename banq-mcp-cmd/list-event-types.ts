import {
  event_catalog_entry,
  EVENT_DEFINITIONS,
} from "../contract/events/event-catalogue.ts";
import { define_tool } from "./tool/define.ts";
import { render_list_event_types } from "./prompts/summary.ts";

/**
 * `list_event_types` — static catalogue of supported historical events.
 */
export function list_event_types() {
  const events = EVENT_DEFINITIONS.map(event_catalog_entry);
  const structured = {
    count: events.length,
    events,
  };
  return structured;
}

export const list_event_types_tool = define_tool({
  run: () => list_event_types(),
  render: (data) => render_list_event_types({ events: data.events }),
});
