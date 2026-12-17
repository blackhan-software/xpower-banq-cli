export const RUN_VERSIONS = ["v11a", "v11b", "v11c"] as const;
export type RunVersion = typeof RUN_VERSIONS[number];
