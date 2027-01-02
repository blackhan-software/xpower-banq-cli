import type { Decimal } from "decimal.js";
import { UNIT_BIG, UNIT_TWO } from "../../constant/index.ts";
import { as_decimal } from "../../function/as-decimal.ts";
import type { Util } from "./types.ts";

export type RateInfo = {
  base: bigint;
  rate: bigint;
  spread: bigint;
  util: bigint;
};
export function supply_rate_by(
  util: Util,
  info: RateInfo,
): Decimal {
  const rate = rate_by(
    util.meanValue,
    info.base,
    info.util,
    info.rate,
  );
  const less = UNIT_BIG - info.spread;
  const adjusted = (rate * less) / UNIT_BIG;
  const sura = (adjusted * util.meanValue) / UNIT_BIG;
  return as_decimal(sura);
}
export function borrow_rate_by(
  util: Util,
  info: RateInfo,
): Decimal {
  const rate = rate_by(
    util.meanValue,
    info.base,
    info.util,
    info.rate,
  );
  const less = UNIT_BIG + info.spread;
  const bora = (rate * less) / UNIT_BIG;
  return as_decimal(bora);
}
export function rate_by(
  util: bigint,
  base: bigint,
  util_optimal: bigint,
  rate_optimal: bigint,
): bigint {
  if (util === 0n) {
    return 0n;
  }
  let rate: bigint;
  if (util <= util_optimal && util_optimal > 0) {
    rate = (util * rate_optimal) / util_optimal;
  } else {
    const d1U = UNIT_BIG - util_optimal; // d1U = 1 - U_optimal
    const d1R = UNIT_BIG - rate_optimal; // d1R = 1 - R_optimal
    const dUR = util_optimal - rate_optimal; // dUR = U_optimal - R_optimal
    // u×(1-R) >= 1×(U-R) because 0 < u > U
    rate = (util * d1R - UNIT_BIG * dUR) / d1U;
  }
  if (rate > UNIT_TWO - base) {
    return UNIT_TWO;
  }
  return rate + base;
}
