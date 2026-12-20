import { isCallException } from "ethers";

import type { GasOptions } from "../../arg/opt-gas.ts";
import { opt_gas } from "../../arg/opt-gas.ts";
import { withRetry } from "../../function/with-retry.ts";
import type { BanqArgs } from "../../banq-cli/cli-args.ts";

export type RetryOptions = {
  retry: number;
  retry_gas_factor: number;
};

/** Run a transaction attempt with configured retry count and gas escalation. */
export function retry_tx<T>(
  args: BanqArgs,
  retry_options: RetryOptions,
  run: (gas_options: GasOptions, attempt: number) => Promise<T>,
): Promise<T> {
  const { retry, retry_gas_factor } = retry_options;
  return withRetry((attempt) => {
    const factor = Math.pow(retry_gas_factor, attempt);
    const gas_options = opt_gas(args, factor);
    return run(gas_options, attempt);
  }, {
    maxRetry: retry,
    delayMs: 1_000,
    retryable: (e) => !isCallException(e),
  });
}
