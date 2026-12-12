import { as_decimal } from "../../function/as-decimal.ts";
import {
  borrow_rate_by,
  rate_by,
  type RateInfo,
  supply_rate_by,
} from "../../contract/read/rates.ts";
import Utils, { type Util } from "./utils.ts";

export { borrow_rate_by, rate_by, type RateInfo, supply_rate_by };
export function format(
  info: RateInfo,
  digits: number,
) {
  const { base, rate, spread, util } = retype(info);
  return {
    u: util.toExponential(digits),
    r: rate.toExponential(digits),
    Δ: spread.toExponential(digits),
    b: base.toExponential(digits),
  };
}
export function retype(
  info: RateInfo,
) {
  return {
    base: as_decimal(info.base),
    rate: as_decimal(info.rate),
    spread: as_decimal(info.spread),
    util: as_decimal(info.util),
  };
}
export function* of(
  utils: Util[],
  info: RateInfo,
  digits: number,
) {
  for (let i = 0; i < utils.length; i++) {
    yield usbt(utils[i], info, digits);
  }
}
export type USBT = {
  u: string;
  s: string;
  b: string;
  t: string;
};
function usbt(
  util: Util,
  info: RateInfo,
  digits: number,
): USBT {
  const sura_dec = supply_rate_by(util, info); // sura = supply-rate
  const sura_exp = sura_dec.toExponential(digits);
  const bora_dec = borrow_rate_by(util, info); // bora = borrow-rate
  const bora_exp = bora_dec.toExponential(digits);
  const util_fmt = Utils.format(util, digits);
  const util_exp = util_fmt.meanValue;
  const date_iso = util_fmt.timestamp;
  return {
    u: util_exp, // [u]tilization
    s: sura_exp, // [s]upply-rate
    b: bora_exp, // [b]orrow-rate
    t: date_iso, // [t]imestamp
  };
}
export default {
  format,
  retype,
  of,
  rate_by,
};
