import { Decimal } from "decimal.js";

export const UNIT_BIG = 10n ** 18n;
export const UNIT_TWO = 2n * UNIT_BIG;
export const UNIT_DEC = new Decimal(UNIT_BIG.toString());
export const MAX_UINT40 = (1n << 40n) - 1n;
