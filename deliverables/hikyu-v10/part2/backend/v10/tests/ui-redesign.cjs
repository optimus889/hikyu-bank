const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { chromium } = require("playwright");
const { APP_URL, ROOT } = require("../../v8/runtime.cjs");
const account = require(ROOT + "/private/saltcorn-accounts.json").find(
  (entry) => entry.key === "requester",
);

async function signIn(page) {
  await page.goto(APP_URL + "/auth/login");
  await page.locator("[name=email]").fill(account.email);
  await page.locator("[name=password]").fill(account.password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((url) => url.pathname !== "/auth/login");
}

const pages = [
  ["overview", "Account overview"],
  ["transactions", "Transactions"],
  ["pay-transfer", "Pay & Transfer"],
  ["accounts-cards", "Accounts & Cards"],
  ["insights", "Financial insights"],
  ["support-requests", "Transaction Support Review"],
  ["settings", "Settings"],
  ["demo-tools", "Demo Tools"],
];

async function checkPage(page, title) {
  await page.getByRole("heading", { name: title, level: 1, exact: true }).waitFor();
  assert.equal(await page.locator("h1").count(), 1);
  assert.equal(await page.locator("[data-bank-shell]").count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

async function checkNavigation(page, mobile) {
  const nav = page.getByRole("navigation", { name: "Banking" });
  const toggle = page.getByRole("button", { name: "Menu" });
  for (const [route, title] of pages) {
    if (mobile) {
      assert.equal(await nav.isVisible(), false);
      await toggle.focus();
      await page.keyboard.press("Enter");
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    }
    const link = nav.locator(`a[href="/page/${route}"]`);
    await link.click();
    await page.waitForURL((url) => url.pathname === "/page/" + route);
    await checkPage(page, title);
    if (mobile) await toggle.click();
    assert.equal(await link.getAttribute("aria-current"), "page");
    if (mobile) await toggle.click();
  }

  if (mobile) await toggle.click();
  await nav.getByRole("link", { name: "Support", exact: true }).click();
  const support = page.getByRole("navigation", { name: "Support navigation" });
  await support.getByRole("link", { name: "Support Inbox", exact: true }).click();
  await checkPage(page, "Support Inbox");
  await support.getByRole("link", { name: "Outcome Synchronization", exact: true }).click();
  await checkPage(page, "Support Case Outcome Synchronization");
}

async function checkAccountMenu(page) {
  const account = page.locator("[data-bank-account]");
  await account.locator("summary").click();
  const nativeMenu = account.locator("#accordionSidebar");
  await nativeMenu.getByRole("link", { name: /\bUser\b/ }).click();
  const signOut = nativeMenu.getByText(/log\s*out|sign\s*out/i).first();
  await signOut.waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await account.evaluate((details) => details.open), false);
}

async function checkLedger(page, mobile) {
  await page.goto(APP_URL + "/page/transactions");
  const ledger = page.locator(".v9-transactions");
  await ledger.locator("tbody tr").first().waitFor();
  const amount = ledger.locator("td:last-child").first();
  assert.ok(
    ["right", "end"].includes(await amount.evaluate((cell) => getComputedStyle(cell).textAlign)),
  );
  assert.ok(await ledger.locator("tbody .bank-tag").first().textContent());

  if (mobile) {
    const results = ledger.getByRole("region", { name: "Transaction results" });
    assert.equal(await results.evaluate((box) => box.scrollWidth > box.clientWidth), true);
    await results.evaluate((box) => {
      box.scrollLeft = box.scrollWidth;
    });
    assert.ok(await results.evaluate((box) => box.scrollLeft > 0));
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  }

  const keyword = ledger.getByLabel("Keyword");
  await keyword.fill("synthetic-unmatched-redesign-keyword");
  await ledger.getByRole("button", { name: "Apply filters" }).click();
  await ledger.getByRole("status").getByText("No transactions match these filters.").waitFor();
  const clear = ledger.getByRole("button", { name: "Clear filters" });
  await clear.focus();
  await page.keyboard.press("Enter");
  assert.equal(await keyword.evaluate((input) => input === document.activeElement), true);
  assert.equal(await keyword.inputValue(), "");
  assert.equal(await keyword.evaluate((input) => getComputedStyle(input).outlineStyle), "solid");
  await ledger.locator("tbody tr").first().waitFor();

  const filterFrom = ledger.getByLabel("Start date");
  await filterFrom.fill("2000-01-01");
  const statement = page.locator(".v9-statement");
  if (mobile) {
    assert.equal(await statement.evaluate((panel) => panel.open), false);
    await statement.locator("summary").focus();
    await page.keyboard.press("Enter");
  }
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(await statement.getByLabel("From date").inputValue(), "");
  await statement.getByLabel("From date").fill(today);
  await statement.getByLabel("To date").fill(today);
  const download = page.waitForEvent("download");
  await statement.getByRole("button", { name: "Export a CSV statement" }).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), "hikyu-statement.csv");
  assert.match(await fs.readFile(await file.path(), "utf8"), /Date,Name,Category,Amount/);
  assert.equal(await filterFrom.inputValue(), "2000-01-01");
}

async function checkPaymentConfirmation(page) {
  await page.goto(APP_URL + "/page/pay-transfer?kind=transfer");
  const form = page.locator('form').filter({ has: page.locator('[name=command][value=issue]') });
  await form.getByLabel("From account").selectOption({ index: 0 });
  await form.getByLabel("To account").selectOption({ index: 1 });
  await form.getByLabel("Amount (USD)").fill("1.25");
  await form.getByRole("button", { name: "Review and request verification code" }).click();
  await checkPage(page, "Confirm payment");
  await page.getByLabel("Six-digit verification code").waitFor();
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  try {
    for (const [name, width, height] of [
      ["desktop", 1440, 1000],
      ["mobile", 390, 844],
    ]) {
      const mobile = name === "mobile";
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await signIn(page);
      await page.goto(APP_URL + "/page/transactions");
      await checkNavigation(page, mobile);
      await checkAccountMenu(page);
      await checkLedger(page, mobile);
      await checkPaymentConfirmation(page);
      assert.deepEqual(errors, []);
      await page.close();
      console.log(
        `PASS ${name} ${width}x${height}: navigation, native account menu, focus, table, empty state, CSV and payment confirmation`,
      );
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
