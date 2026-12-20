export async function wait_for(
  check: () => boolean,
  timeout_ms = 2_000,
  poll_ms = 5,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout_ms) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, poll_ms));
  }
  throw new Error(`condition not met within ${timeout_ms}ms`);
}
