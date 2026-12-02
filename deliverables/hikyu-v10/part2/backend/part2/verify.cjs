// Run after deploy.py start, using only the dedicated synthetic installation.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash, randomUUID, X509Certificate } = require("node:crypto");
const { readFileSync, readdirSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright");
const { db } = require("../saltcorn/sdk.cjs");
const { ROOT, WORKFLOW_URL } = require("../v8/runtime.cjs");

const privateDir = join(ROOT, "private");
const read = (file) => JSON.parse(readFileSync(join(privateDir, file)));
const config = read("part2-local.json");
const accounts = read("saltcorn-accounts.json");
const roles = read("roles.json");
const base = `https://localhost:${config.https_port}`;
const support = "/page/support-requests";
const actionPath = "/view/V6_Support_Workflow";
const output = process.env.PART2_SCREENSHOTS;
const observed = [];
const secrets = accounts.flatMap(({ email, password }) => [email, password])
  .concat(roles.map(({ token }) => token));
const marker = "synthetic-private-comment-" + randomUUID();
const supportText = "My transfer confirmation is missing and the payment receipt has not appeared";
const statusOf = (response) => response.status();
const steps = [];

function report(id, expected, actual) {
  steps.push({ id, expected, actual, status: "Pass" });
  console.log(`PASS ${id} — ${actual}`);
}

async function screenshot(page, file) {
  if (!output) return;
  mkdirSync(output, { recursive: true });
  await page.screenshot({ path: join(output, file), animations: "disabled" });
}

async function login(browser, key) {
  const account = accounts.find((row) => row.key === key);
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(12000);
  await page.goto(base + "/auth/login");
  await page.locator("[name=email]").fill(account.email);
  await page.locator("[name=password]").fill(account.password);
  const pending = page.waitForResponse((response) => new URL(response.url()).pathname === "/auth/login"
    && response.request().method() === "POST");
  await page.locator("button[type=submit]").click();
  await page.waitForURL((url) => url.pathname !== "/auth/login");
  const loginResponse = await pending;
  const cookies = (await loginResponse.headersArray()).filter(({ name }) => name.toLowerCase() === "set-cookie");
  const session = cookies.find(({ value }) => value.startsWith("connect.sid="))?.value ?? "";
  assert.ok(/;\s*Secure(?:;|$)/i.test(session));
  assert.ok(/;\s*HttpOnly(?:;|$)/i.test(session));
  assert.ok(/;\s*SameSite=Lax(?:;|$)/i.test(session));
  secrets.push(session.split(";")[0].substring("connect.sid=".length));
  return { page, account };
}

async function state(id) {
  return (await db.query("SELECT id, state, sequence, process_instance_id FROM support_requests WHERE id=$1", [id])).rows[0];
}

async function post(page, fields, csrf) {
  const response = await page.request.post(base + actionPath, {
    headers: { Accept: "application/json", "X-Request-Id": "caller-controlled-" + marker },
    maxRedirects: 0, form: { ...fields, ...(csrf ? { _csrf: csrf } : {}) },
  });
  observed.push({
    id: response.headers()["x-request-id"], instance: response.headers()["x-hikyu-instance"],
    status: response.status(),
  });
  return response;
}

async function engine(tokenId, path, body) {
  const token = roles.find(({ id }) => id === tokenId).token;
  return fetch(WORKFLOW_URL + path, {
    method: body ? "POST" : "GET", signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function ready(expected) {
  for (let n = 0; n < 40; n++) {
    const response = await fetch(base + "/readyz", { signal: AbortSignal.timeout(2000) });
    const health = await response.json();
    if (response.ok && health.components["web-1"] === expected &&
        health.components["web-2"] && health.components.flowable) return;
    await delay(250);
  }
  throw new Error("Readiness did not report the expected web instances.");
}

function deploy(...args) {
  execFileSync("python3", ["backend/part2/deploy.py", ...args], {
    cwd: ROOT, stdio: "ignore", timeout: 90000,
  });
}

async function main() {
  const get = (path) => fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(5000) });
  await ready(true);
  const http = `http://localhost:${config.http_port}`;
  const redirect = await fetch(http + "/page/transactions?check=" + marker, { redirect: "manual" });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), base + "/page/transactions");
  assert.equal((await fetch(http + "/auth/login", { method: "POST", body: marker })).status, 426);
  assert.equal((await get("/healthz")).status, 200);
  assert.equal((await get("/api/transactions")).status, 404);
  assert.equal((await get("/admin")).status, 404);
  assert.equal((await get("/requests")).status, 404);
  assert.equal((await get("/hikyu-v9/transactions")).status, 401);
  assert.equal((await get("/hikyu-v10/review-audit?case=1")).status, 401);
  report("P2-01", "Trusted HTTPS responds, plaintext redirects or rejects writes, privileged and anonymous data paths are blocked.",
    "Verified CA-trusted HTTPS, HTTP 308/426, generic API/admin/engine routes 404, and anonymous data requests 401.");

  // Chromium trusts only this leaf key for the isolated run. Fetch and Playwright
  // API requests separately verify the generated CA and the endpoint hostname.
  const certificate = new X509Certificate(readFileSync(join(privateDir, "tls/server.crt")));
  const pin = createHash("sha256").update(certificate.publicKey.export({ type: "spki", format: "der" })).digest("base64");
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox", "--ignore-certificate-errors-spki-list=" + pin],
  });
  let stopped = false;
  let fixtureId;
  try {
    const owner = await login(browser, "requester");
    const outsider = await login(browser, "other_requester");
    const agent = await login(browser, "service_agent");
    const reviewer = await login(browser, "reviewer");
    const specialist = await login(browser, "supervisor");
    for (const slug of ["overview", "accounts-cards", "transactions", "pay-transfer",
      "insights", "settings", "support-requests", "support-inbox", "case-synchronization", "demo-tools"]) {
      const response = await owner.page.goto(base + "/page/" + slug);
      assert.equal(response.status(), 200, slug);
      assert.equal(new URL(owner.page.url()).pathname, "/page/" + slug);
    }
    await owner.page.goto(base + "/page/transactions");
    await owner.page.locator(".v9-transactions tbody tr").first().waitFor();
    await screenshot(owner.page, "01-transactions.png");
    const instances = new Set();
    for (let attempt = 0; attempt < 8; attempt++) {
      const response = await owner.page.request.get(base + "/hikyu-v9/transactions");
      assert.equal(response.status(), 200);
      assert.ok((await response.json()).rows.length > 0);
      instances.add(response.headers()["x-hikyu-instance"]);
    }
    assert.deepEqual([...instances].sort(), ["web-1", "web-2"]);
    report("P2-02", "The same authenticated session reads the ledger on both healthy web replicas.",
      "Eight authenticated requests reached web-1 and web-2, secure cookie attributes were present, and all ten application pages returned 200.");

    const fixture = await db.query(`INSERT INTO transactions(owner_id, account_id, name, category, kind, posted_date, amount_cents)
      SELECT $1, id, $2, 'Synthetic test', 'expense', now(), -101 FROM accounts WHERE owner_id=$1 ORDER BY id LIMIT 1 RETURNING id`,
      [outsider.account.id, marker]);
    fixtureId = fixture.rows[0].id;
    const url = base + "/hikyu-v9/transactions?q=" + marker;
    assert.equal((await (await owner.page.request.get(url)).json()).rows.length, 0);
    assert.equal((await (await outsider.page.request.get(url)).json()).rows.length, 1);
    await owner.page.goto(base + support);
    const form = owner.page.locator("form").filter({ has: owner.page.locator('[name=command][value=submit]') });
    const request = { command: "submit", business_id: await form.locator("[name=business_id]").inputValue(),
      transaction_id: await form.locator("[name=transaction_id]").inputValue(), description: supportText };
    const ownerCsrf = await form.locator("[name=_csrf]").inputValue();
    assert.equal(statusOf(await post(owner.page, { ...request, transaction_id: fixtureId }, ownerCsrf)), 403);
    const submitted = await post(owner.page, request, ownerCsrf);
    assert.equal(submitted.status(), 200);
    const result = (await submitted.json()).result;
    assert.deepEqual(Object.keys(result).sort(), ["business_id", "id", "sequence", "state"]);
    assert.equal(result.state, "SERVICE_REVIEW");
    const id = result.id;
    const caseSelector = `article[data-business-id="${result.business_id}"]`;
    const auditPath = `/hikyu-v10/review-audit?case=${id}`;
    assert.equal((await outsider.page.request.get(base + auditPath)).status(), 404);
    await outsider.page.goto(base + support);
    assert.equal(await outsider.page.locator(caseSelector).count(), 0);
    report("P2-03", "A customer sees only their transactions and their support records.",
      "The fixture owner saw one matching row and the other customer saw zero, foreign transaction submission returned 403, and another customer's case and audit were unavailable.");

    await agent.page.goto(base + support);
    const agentForm = agent.page.locator(caseSelector + " form");
    const agentCsrf = await agentForm.locator("[name=_csrf]").inputValue();
    assert.equal(statusOf(await post(agent.page,
      { command: "decide", id, expected_sequence: result.sequence, decision: "continue", comment: marker }, agentCsrf)), 200);
    const routed = await state(id);
    assert.equal(routed.state, "PAYMENT_REVIEW");
    const decision = { command: "decide", id, expected_sequence: routed.sequence, decision: "complete", comment: marker };
    const direct = "/requests/" + routed.process_instance_id;
    assert.equal((await engine("supervisor.gamma", direct)).status, 403);
    assert.equal((await engine("supervisor.gamma", direct + "/decision", decision)).status, 403);
    assert.equal((await engine("reviewer.beta", direct + "/decision", decision)).status, 403);
    assert.equal((await engine("supervisor.gamma", direct + "/review-audit")).status, 403);
    const receipt = await (await engine("connector.local", direct + "/review-audit")).json();
    assert.equal(receipt.assignee, "sc-user-" + specialist.account.id);
    assert.equal(receipt.routing.reason, "ai_payment_tracking");
    assert.ok(Date.parse(receipt.assigned_at));
    assert.equal((await reviewer.page.request.get(base + auditPath)).status(), 404);
    await reviewer.page.goto(base + support);
    assert.equal(await reviewer.page.locator(caseSelector).count(), 0);
    await specialist.page.goto(base + support);
    const cs = await specialist.page.locator(caseSelector + " form [name=_csrf]").inputValue();
    assert.ok([302, 303, 403].includes(statusOf(await post(specialist.page, decision))));
    assert.equal(statusOf(await post(specialist.page,
      { ...decision, expected_sequence: routed.sequence - 1 }, cs)), 409);
    assert.equal((await state(id)).state, "PAYMENT_REVIEW");
    report("P2-04", "Only the named specialist can complete the payment task with a fresh version and valid CSRF token.",
      "Wrong specialist, ordinary reviewer and unauthorized engine audit returned 403, stale version returned 409, and missing CSRF left the case open.");

    deploy("stop-web", "--instance", "1");
    stopped = true;
    await ready(false);
    const before = await owner.page.request.get(base + "/hikyu-v9/transactions");
    assert.equal(before.status(), 200);
    assert.equal(before.headers()["x-hikyu-instance"], "web-2");
    const finished = await post(specialist.page, decision, cs);
    assert.equal(finished.status(), 200);
    assert.equal(finished.headers()["x-hikyu-instance"], "web-2");
    assert.equal((await state(id)).state, "COMPLETED");
    assert.equal((await engine("connector.local", direct + "/review-audit")).status, 200);
    await owner.page.goto(base + auditPath);
    const audit = owner.page.locator("[data-payment-audit]");
    assert.match(await audit.innerText(), /Completed/);
    assert.doesNotMatch(await audit.innerText(), new RegExp(marker));
    assert.doesNotMatch(await audit.innerText(), /transfer confirmation is missing/);
    await screenshot(owner.page, "02-payment-audit.png");
    const metrics = await (await get("/metrics")).json();
    assert.equal(metrics.ready, true);
    assert.equal(metrics.components["web-1"], false);
    assert.ok(metrics.requests["bank:200"] >= 8);
    const healthPage = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    await healthPage.goto(base + "/readyz");
    assert.match(await healthPage.locator("body").innerText(), /"web-1":false/);
    await screenshot(healthPage, "03-readiness.png");
    deploy("start");
    stopped = false;
    await ready(true);
    report("P2-05", "Stop one web process, keep the same session, commit an approval on the survivor, then restore both.",
      "Readiness showed web-1 down and web-2 up. Existing customer and specialist sessions read and wrote through web-2. The owner saw Completed and both replicas returned healthy.");

    await delay(300);
    const logs = readdirSync(privateDir).filter((file) => file.endsWith(".log"))
      .map((file) => readFileSync(join(privateDir, file), "utf8"));
    const entries = logs.flatMap((log) => log.split("\n").filter((line) => line.startsWith("{"))
      .flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }));
    for (const event of [submitted, finished]) {
      const id = event.headers()["x-request-id"];
      const ingress = entries.find((entry) => entry.event === "ingress_request" && entry.request_id === id);
      const app = entries.find((entry) => entry.event === "workflow_action" && entry.request_id === id);
      assert.ok(ingress && app);
      assert.equal(ingress.instance, app.instance);
      assert.equal(app.case_id, result.id);
      assert.equal(app.status, ingress.status);
    }
    const joined = logs.join("\n");
    assert.ok([...secrets, marker, supportText].filter(Boolean).every((secret) => !joined.includes(secret)),
      "Private application logs must exclude all synthetic credential and content markers.");
    assert.ok(observed.every((item) => /^[0-9a-f-]{36}$/.test(item.id)));
    report("P2-06", "Proxy and workflow logs correlate using generated IDs and omit tested sensitive fields.",
      "Matched submission and decision across JSON logs by request ID, case ID and replica. Scanned logs for synthetic credentials, session cookies, tokens, query markers, descriptions and comments.");

    console.log(JSON.stringify({ checks: steps, verified_case_count: 1 }));
  } finally {
    await browser.close();
    if (stopped) deploy("start");
    if (fixtureId) await db.query("DELETE FROM transactions WHERE id=$1", [fixtureId]);
  }
}
main().catch((error) => {
  let message = error.message;
  for (const secret of [...secrets, marker, supportText].filter(Boolean)) message = message.replaceAll(secret, "[redacted]");
  console.error(message);
  process.exitCode = 1;
}).finally(() => db.close());
