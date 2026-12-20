/** Convert unix seconds to an ISO-8601 timestamp. */
export function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}
