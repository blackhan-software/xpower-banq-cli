import type { RunVersion } from "../version.ts";

import ACMA_v11b from "./version/acma-abi.v11b.json" with { type: "json" };
import ACMA_v11c from "./version/acma-abi.v11c.json" with { type: "json" };
import ACMA_v12a from "./version/acma-abi.v12a.json" with { type: "json" };

import CAPS_v11b from "./version/caps-abi.v11b.json" with { type: "json" };
import CAPS_v11c from "./version/caps-abi.v11c.json" with { type: "json" };
import CAPS_v12a from "./version/caps-abi.v12a.json" with { type: "json" };
import POLS_v11b from "./version/pols-abi.v11b.json" with { type: "json" };
import POLS_v11c from "./version/pols-abi.v11c.json" with { type: "json" };
import POLS_v12a from "./version/pols-abi.v12a.json" with { type: "json" };
import POOL_v11b from "./version/pool-abi.v11b.json" with { type: "json" };
import POOL_v11c from "./version/pool-abi.v11c.json" with { type: "json" };
import POOL_v12a from "./version/pool-abi.v12a.json" with { type: "json" };

import VAULT_v11b from "./version/vault-abi.v11b.json" with { type: "json" };
import VAULT_v11c from "./version/vault-abi.v11c.json" with { type: "json" };
import VAULT_v12a from "./version/vault-abi.v12a.json" with { type: "json" };

import ORACLE_v11b from "./version/oracle-abi.v11b.json" with { type: "json" };
import ORACLE_v11c from "./version/oracle-abi.v11c.json" with { type: "json" };
import ORACLE_v12a from "./version/oracle-abi.v12a.json" with { type: "json" };

import POSITION_v11b from "./version/position-abi.v11b.json" with {
  type: "json",
};
import POSITION_v11c from "./version/position-abi.v11c.json" with {
  type: "json",
};
import POSITION_v12a from "./version/position-abi.v12a.json" with {
  type: "json",
};

const ABIS = {
  acma: { v11b: ACMA_v11b, v11c: ACMA_v11c, v12a: ACMA_v12a },
  caps: { v11b: CAPS_v11b, v11c: CAPS_v11c, v12a: CAPS_v12a },
  oracle: {
    v11b: ORACLE_v11b,
    v11c: ORACLE_v11c,
    v12a: ORACLE_v12a,
  },
  pols: { v11b: POLS_v11b, v11c: POLS_v11c, v12a: POLS_v12a },
  pool: { v11b: POOL_v11b, v11c: POOL_v11c, v12a: POOL_v12a },
  position: {
    v11b: POSITION_v11b,
    v11c: POSITION_v11c,
    v12a: POSITION_v12a,
  },
  vault: { v11b: VAULT_v11b, v11c: VAULT_v11c, v12a: VAULT_v12a },
} as const;

export const acma_abi = (v: RunVersion) => ABIS.acma[v];
export const pool_abi = (v: RunVersion) => ABIS.pool[v];
export const caps_abi = (v: RunVersion) => ABIS.caps[v];
export const pols_abi = (v: RunVersion) => ABIS.pols[v];
export const vault_abi = (v: RunVersion) => ABIS.vault[v];
export const oracle_abi = (v: RunVersion) => ABIS.oracle[v];
export const position_abi = (v: RunVersion) => ABIS.position[v];
