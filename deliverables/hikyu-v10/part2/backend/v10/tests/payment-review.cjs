const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { APP_URL, WORKFLOW_URL, ROOT } = require("../../v8/runtime.cjs");
const { db } = require("../../saltcorn/sdk.cjs");
const accounts = require(ROOT + "/private/saltcorn-accounts.json");
const roles = require(ROOT + "/private/roles.json");
const sessions = new Map();
const support = "/page/support-requests";

async function login(browser, key) {
  const account = accounts.find((entry) => entry.key === key);
  const page = await browser.newPage();
  await page.goto(APP_URL + "/auth/login");
  await page.locator("[name=email]").fill(account.email);
  await page.locator("[name=password]").fill(account.password);
  await page.getByRole("button", { name: /sign\s*in|log\s*in/i }).click();
  await page.waitForURL((url) => url.pathname !== "/auth/login");
  sessions.set(key, { page, account });
}

async function loadCase(key, bid) {
  const { page } = sessions.get(key);
  await page.goto(APP_URL + support);
  const article = page.locator(`article[data-business-id="${bid}"]`);
  await article.waitFor();
  return article;
}

async function submit(description) {
  const { page } = sessions.get("requester");
  await page.goto(APP_URL + support);
  const form = page.locator("form").filter({ has: page.locator("[name=command][value=submit]") });
  const bid = await form.locator("[name=business_id]").inputValue();
  await form.locator("[name=transaction_id]").selectOption({ index: 0 });
  await form.locator("[name=description]").fill(description);
  await form.getByRole("button", { name: "Submit support request" }).click();
  const article = page.locator(`article[data-business-id="${bid}"]`);
  await article.waitFor();
  return { bid, id: Number(await article.getAttribute("data-row-id")) };
}

async function decide(key, bid, decision) {
  const article = await loadCase(key, bid);
  await article.locator("[name=decision]").selectOption(decision);
  await article.locator("[name=comment]").fill("Synthetic V10 review note.");
  const page = sessions.get(key).page;
  const response = page.waitForResponse((r) =>
    r.url().includes("/view/V6_Support_Workflow") && r.request().method() === "POST",
  );
  await article.getByRole("button", { name: "Save decision" }).click();
  assert.equal((await response).status(), 303);
}

async function getRow(id) {
  return (await db.query("SELECT * FROM support_requests WHERE id=$1", [id])).rows[0];
}

async function workflow(role, path, data) {
  const identity = roles.find((entry) => entry.id === role);
  return fetch(WORKFLOW_URL + path, {
    method: data ? "POST" : "GET",
    headers: { Authorization: "Bearer " + identity.token, "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(12000),
  });
}

async function balances() {
  return (
    await db.query("SELECT id, balance_cents FROM accounts ORDER BY id")
  ).rows;
}

async function transactions() {
  return (await db.query("SELECT * FROM transactions ORDER BY id")).rows;
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  try {
    for (const key of ["requester", "other_requester", "service_agent", "supervisor", "reviewer"])
      await login(browser, key);
    const before = { accounts: await balances(), transactions: await transactions() };
    const automatic = await submit("My transfer confirmation is missing and the payment receipt has not appeared");
    let row = await getRow(automatic.id);
    assert.equal(row.state, "SERVICE_REVIEW");
    assert.equal(row.ai_category, "payment_tracking");
    assert.ok(Number(row.ai_confidence) >= 0.90);
    assert.equal(row.ai_model_version, "synthetic-nb-v1");
    await decide("service_agent", automatic.bid, "continue");
    row = await getRow(automatic.id);
    assert.equal(row.state, "PAYMENT_REVIEW");
    assert.equal(row.current_role, "supervisor");
    const workflowPath = "/requests/" + row.process_instance_id;
    const auditPath = `/hikyu-v10/review-audit?case=${automatic.id}`;
    const audit = await (await workflow("connector.local", workflowPath + "/review-audit")).json();
    const designated = "sc-user-" + sessions.get("supervisor").account.id;
    assert.equal(audit.assignee, designated);
    assert.equal(audit.routing.reason, "ai_payment_tracking");
    assert.ok(Date.parse(audit.assigned_at));
    assert.equal(audit.decision, null);
    console.log("PASS 1 — Real classifier, agent handoff, BPMN payment task and exact assignee");

    const owner = sessions.get("requester").page;
    const article = await loadCase("requester", automatic.bid);
    await article.getByRole("link", { name: "Payment review audit" }).click();
    await owner.locator("[data-payment-audit]").waitFor();
    assert.match(await owner.locator("main").innerText(), /AI-assisted payment tracking/);
    assert.doesNotMatch(await owner.locator("main").innerText(), /transfer confirmation is missing/);
    const outsider = sessions.get("other_requester").page;
    assert.equal((await outsider.request.get(APP_URL + auditPath)).status(), 404);
    const reviewer = sessions.get("reviewer").page;
    assert.equal((await reviewer.request.get(APP_URL + auditPath)).status(), 404);
    const anonymous = await browser.newContext();
    assert.equal((await anonymous.request.get(APP_URL + auditPath)).status(), 401);
    await anonymous.close();
    assert.equal((await workflow("supervisor.gamma", workflowPath + "/review-audit")).status, 403);
    console.log("PASS 2 — Audit receipt access, data minimization and connector authorization");

    const attempt = { expected_sequence: row.sequence, decision: "complete", comment: "Synthetic." };
    assert.equal((await workflow("supervisor.gamma", workflowPath + "/decision", attempt)).status, 403);
    assert.equal((await workflow("reviewer.beta", workflowPath + "/decision", attempt)).status, 403);
    assert.equal((await workflow(designated, workflowPath + "/decision", {
      ...attempt, expected_sequence: row.sequence - 1,
    })).status, 409);
    const supervisor = sessions.get("supervisor").page;
    const blocked = await supervisor.request.post(APP_URL + "/view/V6_Support_Workflow", {
      headers: { Accept: "application/json" }, maxRedirects: 0,
      form: { command: "decide", id: automatic.id, ...attempt },
    });
    // Saltcorn may use a redirect to its CSRF error page.
    assert.ok([302, 303, 403].includes(blocked.status()), "Missing CSRF token must be rejected");
    assert.equal((await getRow(automatic.id)).state, "PAYMENT_REVIEW");
    console.log("PASS 3 — Same-role impostor, ordinary reviewer, stale version and missing CSRF rejected");

    await decide("supervisor", automatic.bid, "complete");
    const completed = await getRow(automatic.id);
    assert.equal(completed.state, "COMPLETED");
    assert.equal(completed.outcome, "completed");
    await owner.reload();
    const receipt = await owner.locator("[data-payment-audit]").innerText();
    assert.match(receipt, /Completed/);
    assert.doesNotMatch(receipt, /Synthetic V10 review note/);
    const finalAudit = await (await workflow("connector.local", workflowPath + "/review-audit")).json();
    assert.equal(finalAudit.decision, "complete");
    assert.equal(finalAudit.assigned_at, audit.assigned_at);
    assert.ok(Date.parse(finalAudit.decided_at) >= Date.parse(finalAudit.assigned_at));
    assert.equal((await supervisor.request.get(APP_URL + auditPath)).status(), 200);
    if (process.env.V10_AUDIT_SCREENSHOT)
      await owner.screenshot({ path: process.env.V10_AUDIT_SCREENSHOT, fullPage: true });
    console.log("PASS 4 — Human completion, persisted PostgreSQL terminal state and Flowable audit after reload");

    const ordinary = await submit("My card is locked and purchases are blocked");
    await decide("service_agent", ordinary.bid, "continue");
    assert.equal((await getRow(ordinary.id)).state, "REVIEWER_REVIEW");
    await decide("reviewer", ordinary.bid, "complete");
    assert.equal((await getRow(ordinary.id)).state, "COMPLETED");
    console.log("PASS 5 — Non-payment case follows the V9 reviewer group path");

    const manual = await submit("qxz zzz xyz");
    assert.equal((await getRow(manual.id)).ai_category, "unclassified");
    await decide("service_agent", manual.bid, "specialist");
    const referred = await getRow(manual.id);
    assert.equal(referred.state, "PAYMENT_REVIEW");
    const manualAudit = await (await workflow("connector.local",
      "/requests/" + referred.process_instance_id + "/review-audit")).json();
    assert.equal(manualAudit.routing.reason, "agent_referral");
    assert.equal(manualAudit.routing.ai_category, "unclassified");
    await decide("supervisor", manual.bid, "reject");
    assert.equal((await getRow(manual.id)).state, "REJECTED");
    console.log("PASS 6 — Ambiguous description can be referred by an agent and rejected by a specialist");

    assert.deepEqual(await balances(), before.accounts);
    assert.deepEqual(await transactions(), before.transactions);
    console.log("PASS 7 — All tested review paths left accounts and ledger rows unchanged");

    await owner.goto(APP_URL + "/page/transactions");
    const panel = owner.locator(".v9-transactions");
    await panel.getByLabel("Keyword").fill("V10 synthetic no match");
    await panel.getByRole("button", { name: "Apply filters" }).click();
    await panel.getByText("V10 synthetic no match", { exact: false }).waitFor();
    await panel.getByRole("button", { name: "Clear filters" }).click();
    assert.equal(await panel.getByLabel("Keyword").evaluate((input) => input === document.activeElement), true);
    assert.equal(await panel.getByLabel("Keyword").inputValue(), "");
    await panel.getByText("No filters applied.", { exact: true }).waitFor();
    console.log("PASS 8 — V9 Active Filters clears and keyboard focus returns to Keyword");
    console.log("Results: 8 passed");
  } finally {
    await browser.close();
    await db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
