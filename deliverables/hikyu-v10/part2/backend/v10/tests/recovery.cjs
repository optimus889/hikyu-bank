/* This test restarts Flowable in an isolated V10 demo. Run the payment-review test first. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { once } = require("node:events");
const { chromium } = require("playwright");
const runtime = require("../../v8/runtime.cjs");
const { db } = require("../../saltcorn/sdk.cjs");
const privateDir = path.join(runtime.ROOT, "private");
const roles = require(path.join(privateDir, "roles.json"));
const accounts = require(path.join(privateDir, "saltcorn-accounts.json"));
const exec = promisify(execFile);

async function call(role, endpoint, data, expected = 200) {
  const token = roles.find((entry) => entry.id === role).token;
  const response = await fetch(runtime.WORKFLOW_URL + endpoint, {
    method: data ? "POST" : "GET",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  assert.equal(response.status, expected);
  return response.json();
}

async function ready(expected) {
  for (let tries = 0; tries < 80; tries++) {
    let running = false;
    try {
      running = (await fetch(runtime.WORKFLOW_URL + "/health", {
        signal: AbortSignal.timeout(600),
      })).ok;
    } catch {}
    if (running === expected) return;
    await delay(250);
  }
  throw new Error(`Flowable did not become ${expected ? "ready" : "offline"}.`);
}

async function main() {
  assert.ok(fs.existsSync(path.join(privateDir, "v10-ready.json")), "Start an isolated V10 demo first.");
  const part2 = fs.existsSync(path.join(privateDir, "part2-local.json"));
  const pid = part2
    ? require(path.join(privateDir, "part2-processes.json")).workflow.pid
    : require(path.join(privateDir, "service-pids.json")).workflow;
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  const { stdout: command } = await exec("ps", ["-ww", "-p", String(pid), "-o", "command="]);
  assert.match(command, /(?:^|[/\s])java\s+.*\bdemo\.WorkflowServer\s*$/);
  const requester = accounts.find((entry) => entry.key === "requester");
  const { rows: candidates } = await db.query(
    "SELECT id, process_instance_id FROM support_requests WHERE state='COMPLETED' AND ai_category='payment_tracking' AND owner_id=$1 ORDER BY id DESC LIMIT 1",
    [requester.id],
  );
  assert.ok(candidates.length, "Run payment-review.cjs first.");
  const row = candidates[0];
  const endpoint = "/requests/" + row.process_instance_id + "/review-audit";
  const original = await call("connector.local", endpoint);
  assert.equal(original.decision, "complete");

  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  let faultProcess, stopped = false;
  const temporary = fs.mkdtempSync(path.join(privateDir, "v10-fault-"));
  const fixture = path.join(temporary, "classifier.py");
  try {
    const page = await browser.newPage();
    await page.goto(runtime.APP_URL + "/auth/login");
    await page.locator("[name=email]").fill(requester.email);
    await page.locator("[name=password]").fill(requester.password);
    await page.locator("button[type=submit]").click();
    await page.waitForURL((url) => url.pathname !== "/auth/login");
    const url = runtime.APP_URL + "/hikyu-v10/review-audit?case=" + row.id;
    assert.equal((await page.request.get(url)).status(), 200);
    process.kill(pid, "SIGTERM");
    stopped = true;
    await ready(false);
    const offline = await page.request.get(url);
    assert.equal(offline.status(), 503);
    assert.match(await offline.text(), /Refresh to try again/);
    assert.equal((await db.query("SELECT state FROM support_requests WHERE id=$1", [row.id])).rows[0].state, "COMPLETED");
    console.log("PASS — Actual Flowable outage returns retryable audit 503 and preserves PostgreSQL terminal state");

    fs.writeFileSync(fixture, "raise SystemExit(2)\n", { flag: "wx", mode: 0o600 });
    const log = fs.openSync(path.join(privateDir, "v10-fault-workflow.log"), "a", 0o600);
    try {
      faultProcess = spawn("bash", [path.join(privateDir, "start-workflow.sh")], {
        env: { ...process.env, ...runtime.environment(), V6_AI_SCRIPT: fixture },
        cwd: runtime.ROOT,
        stdio: ["ignore", log, log],
      });
    } finally {
      fs.closeSync(log);
    }
    await ready(true);
    let result = await call("requester.demo", "/requests", {
      business_id: "v10-fault-" + randomUUID(),
      description: "A synthetic missing payment receipt",
    }, 201);
    assert.equal(result.stage, "manualTriage");
    assert.equal(result.ai_status, "failed");
    const decision = "/requests/" + result.process_instance_id + "/decision";
    result = await call("service.alpha", decision, {
      expected_sequence: result.sequence, decision: "continue", comment: "Synthetic manual triage.",
    });
    assert.equal(result.stage, "agentReview");
    result = await call("service.alpha", decision, {
      expected_sequence: result.sequence, decision: "specialist", comment: "Synthetic referral.",
    });
    assert.equal(result.stage, "paymentReview");
    const manual = await call("connector.local", "/requests/" + result.process_instance_id + "/review-audit");
    assert.equal(manual.routing.reason, "agent_referral");
    assert.equal(manual.routing.ai_status, "failed");
    assert.equal(manual.routing.ai_category, undefined);
    console.log("PASS — Controlled classifier process failure triggers actual Flowable manual triage and referral");
  } finally {
    await browser.close();
    if (faultProcess && faultProcess.exitCode === null && faultProcess.signalCode === null) {
      const exited = once(faultProcess, "exit");
      faultProcess.kill("SIGTERM");
      await exited;
    }
    fs.rmSync(temporary, { recursive: true, force: true });
    if (stopped) {
      await ready(false);
      await exec("python3", part2 ? ["backend/part2/deploy.py", "start"]
        : ["backend/prepare_v10.py", "--start-only"], {
        cwd: runtime.ROOT, timeout: 60000,
      });
      await ready(true);
    }
  }
  assert.deepEqual(await call("connector.local", endpoint), original);
  const restored = await call("requester.demo", "/requests", {
    business_id: "v10-restored-" + randomUUID(),
    description: "My transfer confirmation is missing and the payment receipt has not appeared",
  }, 201);
  assert.equal(restored.ai_status, "succeeded");
  assert.equal(JSON.parse(restored.ai_result).category, "payment_tracking");
  console.log("PASS — Normal model restored and the original Flowable receipt survives the engine restart");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => db.close());
