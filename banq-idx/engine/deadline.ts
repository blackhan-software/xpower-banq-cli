import { with_timeout } from "../../function/with-timeout.ts";
import { IndexError } from "./error.ts";

/** Race `promise` against an absolute deadline, using an `IndexError` timeout. */
export function with_deadline<T>(
  promise: Promise<T>,
  deadline: number,
  message: string,
): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    return Promise.reject(new IndexError("timeout", message));
  }
  return with_timeout(
    promise,
    Math.max(1, remaining),
    () => new IndexError("timeout", message),
  );
}
