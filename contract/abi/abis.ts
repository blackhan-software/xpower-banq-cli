import type { RunVersion } from "../version.ts";

import ACMA_v11a from "./version/acma-abi.v11a.json" with { type: "json" };
import ACMA_v11b from "./version/acma-abi.v11b.json" with { type: "json" };
import ACMA_v11c from "./version/acma-abi.v11c.json" with { type: "json" };

import CAPS_v11a from "./version/caps-abi.v11a.json" with { type: "json" };
import CAPS_v11b from "./version/caps-abi.v11b.json" with { type: "json" };
import CAPS_v11c from "./version/caps-abi.v11c.json" with { type: "json" };
import POLS_v11a from "./version/pols-abi.v11a.json" with { type: "json" };
import POLS_v11b from "./version/pols-abi.v11b.json" with { type: "json" };
import POLS_v11c from "./version/pols-abi.v11c.json" with { type: "json" };
import POOL_v11a from "./version/pool-abi.v11a.json" with { type: "json" };
import POOL_v11b from "./version/pool-abi.v11b.json" with { type: "json" };
import POOL_v11c from "./version/pool-abi.v11c.json" with { type: "json" };

import VAULT_v11a from "./version/vault-abi.v11a.json" with { type: "json" };
import VAULT_v11b from "./version/vault-abi.v11b.json" with { type: "json" };
import VAULT_v11c from "./version/vault-abi.v11c.json" with { type: "json" };

import ORACLE_v11a from "./version/oracle-abi.v11a.json" with { type: "json" };
import ORACLE_v11b from "./version/oracle-abi.v11b.json" with { type: "json" };
import ORACLE_v11c from "./version/oracle-abi.v11c.json" with { type: "json" };

import POSITION_v11a from "./version/position-abi.v11a.json" with {
  type: "json",
};
import POSITION_v11b from "./version/position-abi.v11b.json" with {
  type: "json",
};
import POSITION_v11c from "./version/position-abi.v11c.json" with {
  type: "json",
};

const ABIS = {
  acma: { v11a: ACMA_v11a, v11b: ACMA_v11b, v11c: ACMA_v11c },
  caps: { v11a: CAPS_v11a, v11b: CAPS_v11b, v11c: CAPS_v11c },
  oracle: { v11a: ORACLE_v11a, v11b: ORACLE_v11b, v11c: ORACLE_v11c },
  pols: { v11a: POLS_v11a, v11b: POLS_v11b, v11c: POLS_v11c },
  pool: { v11a: POOL_v11a, v11b: POOL_v11b, v11c: POOL_v11c },
  position: {
    v11a: POSITION_v11a,
    v11b: POSITION_v11b,
    v11c: POSITION_v11c,
  },
  vault: { v11a: VAULT_v11a, v11b: VAULT_v11b, v11c: VAULT_v11c },
} as const;

export const acma_abi = (v: RunVersion) => ABIS.acma[v];
export const pool_abi = (v: RunVersion) => ABIS.pool[v];
export const caps_abi = (v: RunVersion) => ABIS.caps[v];
export const pols_abi = (v: RunVersion) => ABIS.pols[v];
export const vault_abi = (v: RunVersion) => ABIS.vault[v];
export const oracle_abi = (v: RunVersion) => ABIS.oracle[v];
export const position_abi = (v: RunVersion) => ABIS.position[v];
