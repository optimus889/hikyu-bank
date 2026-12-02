const assert = require("node:assert/strict");
process.env.HIKYU_RUNTIME_DB = "1";
const { db } = require("../saltcorn/sdk.cjs");

async function main() {
  const { rows: [runtime] } = await db.query(`
    SELECT current_user AS role, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create,
      has_database_privilege(current_user, 'postgres', 'CONNECT') AS can_connect_elsewhere,
      has_table_privilege(current_user, 'public.transactions', 'TRUNCATE') AS can_truncate,
      has_table_privilege(current_user, 'public._sc_session', 'INSERT') AS session_write,
      to_regclass('public.hikyu_transactions_owner_posted_idx') IS NOT NULL AS index_installed
    FROM pg_roles WHERE rolname=current_user`);
  assert.equal(runtime.role, "hikyu_runtime");
  for (const key of ["rolsuper", "rolcreatedb", "rolcreaterole", "rolreplication",
    "rolbypassrls", "can_create", "can_connect_elsewhere", "can_truncate"])
    assert.equal(runtime[key], false, key);
  assert.equal(runtime.session_write, true);
  assert.equal(runtime.index_installed, true);
  console.log("PASS P2-07 — Connected as hikyu_runtime. Shared sessions and the ledger index are present. Administrative and schema privileges are absent.");
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.close());
