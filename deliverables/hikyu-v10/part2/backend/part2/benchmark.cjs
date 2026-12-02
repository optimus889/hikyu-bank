// Compare the real V9/V10 ledger query before and after the Part 2 index.
// A temporary, session-private relation shadows the real ledger throughout.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { db } = require("../saltcorn/sdk.cjs");
const { transactionQuery } = require("../v9/filters.cjs");

const cases = [
  ["default", {}],
  ["UTC date range", { from: "2026-05-10", to: "2026-05-15" }],
  ["page 8", { page: "8" }],
];
const count = 180000;
const samples = 48;
const percentile = (numbers, fraction) =>
  Number([...numbers].sort((a, b) => a - b)[Math.ceil(fraction * numbers.length) - 1].toFixed(3));

async function measure(client, sql, params) {
  for (let i = 0; i < 12; i++) await client.query(sql, params);
  const times = [];
  let rows;
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    const result = await client.query(sql, params);
    times.push(performance.now() - start);
    rows = result.rows;
  }
  const plan = (await client.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, params))
    .rows[0]["QUERY PLAN"][0];
  const nodes = [];
  function scan(node) {
    nodes.push(node["Node Type"] + (node["Index Name"] ? " " + node["Index Name"] : ""));
    for (const child of node.Plans ?? []) scan(child);
  }
  scan(plan.Plan);
  return { rows, median_ms: percentile(times, .5), p95_ms: percentile(times, .95),
    explain_execution_ms: plan["Execution Time"], plan: nodes };
}

async function main() {
  let results;
  const { rows: [{ server_version: postgres }] } = await db.query("SHOW server_version");
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL search_path = pg_temp, public");
    await client.query("CREATE TEMP TABLE transactions (LIKE public.transactions INCLUDING DEFAULTS) ON COMMIT DROP");
    await client.query("ALTER TABLE transactions ADD PRIMARY KEY(id)");
    await client.query("CREATE UNIQUE INDEX v6_unique_ledger_leg ON transactions(operation_id, account_id) WHERE operation_id IS NOT NULL");
    await client.query(`
      INSERT INTO transactions (id, owner_id, name, category, kind, posted_date, amount_cents)
      SELECT g, g % 6 + 1, 'Synthetic merchant ' || g, 'Synthetic category',
        CASE WHEN g % 5 = 0 THEN 'income' ELSE 'expense' END,
        '2026-01-01T00:00:00Z'::timestamptz + g * interval '2 minutes', 100 + g % 250
      FROM generate_series(1, $1::int) AS g`, [count]);
    await client.query("ANALYZE transactions");
    const queries = cases.map(([label, query]) => ({ label, ...transactionQuery(3, query) }));
    const before = [];
    for (const { sql, params } of queries) before.push(await measure(client, sql, params));
    await client.query(readFileSync(join(__dirname, "transactions-index.sql"), "utf8"));
    await client.query("ANALYZE transactions");
    results = [];
    for (const [position, { label, sql, params }] of queries.entries()) {
      const { rows: previousRows, ...original } = before[position];
      const { rows: currentRows, ...indexed } = await measure(client, sql, params);
      assert.equal(previousRows.length, 26, label + " has a full page plus lookahead");
      assert.deepEqual(currentRows, previousRows, label + " preserves rows and ordering");
      assert.ok(original.plan.some((step) => step.endsWith("Seq Scan")));
      assert.ok(indexed.plan.some((step) => step.includes("hikyu_transactions_owner_posted_idx")));
      results.push({ request: label, returned_rows: currentRows.length, rows_equal: true, before: original, after: indexed });
    }
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
  console.log(JSON.stringify({ postgres, node: process.version, synthetic_rows: count,
    owners: 6, serial_samples_per_case_per_phase: samples, warmups: 12, results }, null, 2));
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.close());
