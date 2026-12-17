/**
 * Output helpers for long-running/streaming commands.
 *
 * Streaming commands (`--watch`, `track-position`, `xpow-mine`/`xpow-mint`)
 * write line-delimited output directly rather than returning a `CommandResult`.
 * Keeping serialization here makes the stdout contract explicit and ensures
 * bigint values serialize consistently even when the global JSON polyfill has
 * not been loaded (for example in tests).
 */
export type LineWriter = (line: string) => void;

const default_writer: LineWriter = (line) => console.log(line);

/** Serialize a record as one line of JSON (bigints use the `<n>n` convention). */
export function emit_record(
  record: unknown,
  write: LineWriter = default_writer,
): void {
  write(
    JSON.stringify(
      record,
      (_key, value) =>
        typeof value === "bigint" ? `${value.toString()}n` : value,
    ),
  );
}

/** Write one complete line to the stream. */
export function emit_line(
  line: string,
  write: LineWriter = default_writer,
): void {
  write(line);
}
