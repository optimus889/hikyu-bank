// Run as the setup operator before any runtime web process starts.
const { randomBytes } = require("node:crypto");
const { existsSync, readFileSync, renameSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { ROOT } = require("../v8/runtime.cjs");
const { db, init, state } = require("../saltcorn/sdk.cjs");

const role = "hikyu_runtime";
const privateDir = join(ROOT, "private");
const file = join(privateDir, "part2-db.json");
const bootstrap = JSON.parse(readFileSync(join(privateDir, "saltcorn-env.json")));
const saved = existsSync(file) ? JSON.parse(readFileSync(file)) : null;
const password = saved?.PGPASSWORD ?? randomBytes(32).toString("hex");
if (!/^[a-f0-9]{64}$/.test(password) || bootstrap.PGDATABASE !== "saltcorn_v8")
  throw new Error("Unexpected private database configuration.");

async function main() {
  await init();
  await db.withTransaction(async () => {
    const exists = await db.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
    const verb = exists.rowCount ? "ALTER" : "CREATE";
    await db.query(`${verb} ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${password}'`);
    await db.query("REVOKE CONNECT ON DATABASE postgres, template1, hikyu_bank_test, hikyu_v7_demo FROM PUBLIC");
    await db.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await db.query(`GRANT CONNECT ON DATABASE saltcorn_v8 TO ${role}`);
    await db.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
    await db.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
    await db.query(readFileSync(join(__dirname, "transactions-index.sql"), "utf8"));
  });
  // Trust the single local ingress hop. Use Saltcorn's native session and CSRF support.
  await state.getState().setConfig("force_secure_cookies", true);
  await state.getState().setConfig("cookie_samesite", "Lax");
  await state.getState().setConfig("log_sql", false);
  await state.getState().setConfig("cors_enabled", false);
  const write = (target, data) => {
    writeFileSync(target + ".tmp", JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
    renameSync(target + ".tmp", target);
  };
  const accounts = JSON.parse(readFileSync(join(privateDir, "saltcorn-accounts.json")));
  write(join(privateDir, "part2-members.json"),
    accounts.map(({ id, role_id, key }) => ({ id, role_id, key })));
  write(file, { ...bootstrap, PGUSER: role, PGPASSWORD: password,
    HIKYU_VERIFICATION_KEY: saved?.HIKYU_VERIFICATION_KEY ?? randomBytes(32).toString("hex") });
}

main().catch(() => {
  console.error("Part 2 database provisioning failed. Check the isolated setup and the database service.");
  process.exitCode = 1;
}).finally(() => db.close());
