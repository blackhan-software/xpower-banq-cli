export const RUN_VERSIONS = ["v11b", "v11c", "v12a"] as const;
export type RunVersion = typeof RUN_VERSIONS[number];

/** Feed.getQuotes returns target amounts scaled by 1e18 from v12a onward. */
export function feed_quote_scale(run: RunVersion): bigint {
  return RUN_VERSIONS.indexOf(run) >= RUN_VERSIONS.indexOf("v12a")
    ? 10n ** 18n
    : 1n;
}
