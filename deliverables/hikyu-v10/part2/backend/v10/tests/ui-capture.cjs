const { chromium } = require("playwright");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const [target, prefix, directory] = process.argv.slice(2);
if (!target || !prefix || !directory)
  throw new Error("Usage: ui-capture.cjs APP_ROOT before|after OUTPUT_DIRECTORY");
const root = path.resolve(target);
fs.mkdirSync(directory, { recursive: true });
const { APP_URL } = require(path.join(root, "backend/v8/runtime.cjs"));
const { db } = require(path.join(root, "backend/saltcorn/sdk.cjs"));
const account = require(path.join(root, "private/saltcorn-accounts.json")).find(
  (a) => a.key === "requester",
);
const entries = [
  ["Northline Market", "Groceries", -6842, "expense"],
  ["Payroll deposit", "Income", 245000, "income"],
  ["Harbor Coffee", "Food & Drink", -650, "expense"],
  ["City transit pass", "Transport", -2800, "expense"],
  ["Brightline Internet", "Bills", -6499, "expense"],
  ["Savings transfer", "Transfer", -15000, "transfer"],
  ["Oak Street Pharmacy", "Health", -1845, "expense"],
  ["Bookshop refund", "Shopping", 2199, "income"],
];
async function main() {
  const {
    rows: [checking],
  } = await db.query("SELECT id FROM accounts WHERE owner_id=$1 AND account_type='checking'", [
    account.id,
  ]);
  const fixtures = [];
  for (let i = 0; i < entries.length; i++) {
    const [name, category, cents, kind] = entries[i];
    const {
      rows: [row],
    } = await db.query(
      "INSERT INTO transactions(owner_id,account_id,name,category,posted_date,amount_cents,kind) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [
        account.id,
        checking.id,
        name,
        category,
        "2026-11-21T17:" + String(59 - i).padStart(2, "0") + ":00Z",
        cents,
        kind,
      ],
    );
    fixtures.push(row.id);
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  try {
    for (const [label, width, height] of [
      ["desktop", 1440, 1000],
      ["mobile", 390, 844],
    ]) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      await page.goto(APP_URL + "/auth/login");
      await page.locator("[name=email]").fill(account.email);
      await page.locator("[name=password]").fill(account.password);
      await page.locator("button[type=submit]").click();
      await page.waitForURL((url) => url.pathname !== "/auth/login");
      await page.goto(APP_URL + "/page/transactions");
      const trx = page.locator(".v9-transactions");
      await trx.locator("#v9-from").fill("2026-11-21");
      await trx.locator("#v9-to").fill("2026-11-21");
      await trx.getByRole("button", { name: "Apply filters" }).click();
      await trx
        .locator("#v9-status")
        .getByText(/8 transactions shown/)
        .waitFor();
      assert.equal(await trx.locator("tbody tr").count(), 8);
      await page.screenshot({
        path: path.join(directory, `${prefix}-${label}.png`),
        animations: "disabled",
      });
      await page.close();
    }
    console.log(`Saved ${prefix} desktop and mobile captures.`);
  } finally {
    await browser.close();
    await db.query("DELETE FROM transactions WHERE id=ANY($1::int[])", [fixtures]);
    await db.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
