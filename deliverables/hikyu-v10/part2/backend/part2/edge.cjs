// Loopback TLS ingress and reverse proxy for the local synthetic deployment.
const http = require("node:http");
const https = require("node:https");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

const root = resolve(__dirname, "../..");
const state = join(root, "private");
const config = JSON.parse(readFileSync(join(state, "part2-local.json")));
const loopback = "127.0.0.1";
function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value) + "\n");
}

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
const hop = ["connection", "transfer-encoding", "keep-alive", "upgrade", "proxy-connection",
  "proxy-authorization", "proxy-authenticate", "trailer", "te"];
function filtered(headers) {
  const out = { ...headers };
  const nominated = String(headers.connection || "").toLowerCase().split(",").map((x) => x.trim());
  for (const key of [...hop, ...nominated]) delete out[key];
  return out;
}
function secureCookies(values) {
  return values.map((cookie) => cookie +
    (/;\s*secure(?:;|$)/i.test(cookie) ? "" : "; Secure") +
    (/;\s*samesite=/i.test(cookie) ? "" : "; SameSite=Lax"));
}

function startProxy() {
  const pool = [config.app_port, config.replica_port].map((port, index) => ({
    id: "web-" + (index + 1), port, path: "/hikyu-v10/healthz",
  }));
  const workflow = { id: "flowable", port: config.workflow_port, path: "/health" };
  const targets = [workflow, ...pool];
  const counters = {};
  let cursor = 0;
  let checking = false;
  async function probe(target) {
    try {
      const resp = await fetch(`http://${loopback}:${target.port}${target.path}`, {
        signal: AbortSignal.timeout(700), redirect: "error",
      });
      const data = await resp.json();
      target.ready = resp.ok && data.ready === true &&
        (target === workflow || data.instance === target.id);
    } catch {
      target.ready = false;
    }
  }
  async function check() {
    if (checking) return;
    checking = true;
    try { await Promise.all(targets.map(probe)); }
    finally { checking = false; }
  }
  void check();
  setInterval(check, 1000).unref();

  function serve(req, res) {
    const requestId = randomUUID();
    const started = performance.now();
    const requestPath = req.url?.split("?")[0];
    let route = "bank";
    let upstream;
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.on("finish", () => {
      const key = `${route}:${res.statusCode}`;
      counters[key] = (counters[key] || 0) + 1;
      console.log(JSON.stringify({
        ts: new Date().toISOString(), event: "ingress_request", request_id: requestId,
        route, status: res.statusCode, instance: upstream?.id ?? "edge",
        duration_ms: Math.round((performance.now() - started) * 10) / 10,
      }));
    });
    if (!new Set([`localhost:${config.https_port}`, `${loopback}:${config.https_port}`]).has(req.headers.host)
      || !requestPath?.startsWith("/") || requestPath.startsWith("//") || requestPath.includes("\\")) {
      route = "rejected";
      return json(res, 400, { error: "Invalid request target" });
    }
    if (["/healthz", "/readyz", "/metrics"].includes(requestPath)) {
      route = "monitor";
      if (!["GET", "HEAD"].includes(req.method)) return json(res, 405, { error: "Method not allowed" });
      const ready = workflow.ready && pool.some((target) => target.ready);
      const status = Object.fromEntries(targets.map((target) => [target.id, Boolean(target.ready)]));
      if (requestPath === "/healthz") return json(res, 200, { live: true });
      if (requestPath === "/readyz") return json(res, ready ? 200 : 503, { ready: Boolean(ready), components: status });
      return json(res, 200, { ready: Boolean(ready), components: status, requests: counters });
    }
    const appRoutes = /^\/(?:$|auth\/(?:login|logout)$|page\/(?:overview|accounts-cards|transactions|pay-transfer|insights|notifications|settings|support-requests|support-inbox|case-synchronization|demo-tools|alerts|credit-card|transfers|bill-pay|peer-payments)$|hikyu-v9\/transactions$|hikyu-v10\/review-audit$)/;
    const appAction = req.method === "POST" &&
      /^\/view\/(?:V6_Support_Workflow|V6_Banking_(?:overview|accounts|transactions|pay|insights|settings|purchase)|V7_(?:inbox|sync))$/.test(requestPath);
    const assetPath = /^\/(?:static_assets|plugins|hikyu-ui|hikyu-v9)\/[A-Za-z0-9_@.\/-]+\.(?:js|css|svg|png|jpe?g|gif|ico|woff2?|ttf)$/i;
    const isAsset = ["GET", "HEAD"].includes(req.method) &&
      (requestPath === "/favicon.ico" || (assetPath.test(requestPath) &&
      !requestPath.split("/").some((piece) => piece === ".." || piece === ".")));
    if (!isAsset && !appAction && !appRoutes.test(requestPath)) {
      route = "blocked";
      return json(res, 404, { error: "Not found" });
    }
    route = isAsset ? "asset" : requestPath.startsWith("/auth/") ? "auth"
      : requestPath === "/view/V6_Support_Workflow" || requestPath === "/hikyu-v10/review-audit"
        || requestPath === "/page/support-requests" ? "support" : "bank";
    const canRetry = ["GET", "HEAD"].includes(req.method) && requestPath !== "/auth/logout";
    const candidates = pool.filter((target) => target.ready);
    if (candidates.length) {
      const offset = cursor++ % candidates.length;
      candidates.push(...candidates.splice(0, offset));
    }

    function send(index) {
      upstream = candidates[index];
      if (!upstream) return json(res, 503, { error: "Service temporarily unavailable" });
      const headers = filtered(req.headers);
      for (const name of Object.keys(headers)) {
        if (name === "forwarded" || name.startsWith("x-forwarded-") || name === "x-real-ip" ||
          name === "authorization" || name === "x-request-id") delete headers[name];
      }
      headers["x-forwarded-proto"] = "https";
      headers["x-request-id"] = requestId;
      const outgoing = http.request({
        host: loopback, port: upstream.port, method: req.method, path: req.url,
        agent: httpAgent, headers, timeout: 20000,
      }, (incoming) => {
        const reply = filtered(incoming.headers);
        if (reply["set-cookie"]) reply["set-cookie"] = secureCookies(reply["set-cookie"]);
        if (!isAsset) reply["cache-control"] = "private, no-store";
        for (const header of ["x-request-id", "x-content-type-options", "referrer-policy", "x-frame-options"])
          delete reply[header];
        reply["x-hikyu-instance"] = upstream.id;
        res.writeHead(incoming.statusCode, reply);
        incoming.on("error", () => res.destroy());
        incoming.pipe(res);
      });
      outgoing.on("timeout", () => outgoing.destroy(new Error("Upstream timeout")));
      outgoing.on("error", () => {
        if (res.destroyed) return;
        if (res.headersSent) return res.destroy();
        upstream.ready = false;
        if (canRetry) {
          return send(index + 1);
        }
        json(res, 503, { error: "Service temporarily unavailable" });
      });
      res.once("close", () => { if (!res.writableFinished) outgoing.destroy(); });
      if (canRetry) outgoing.end();
      else req.pipe(outgoing);
    }
    send(0);
  }

  https.createServer({
    key: readFileSync(join(state, "tls/server.key")),
    cert: readFileSync(join(state, "tls/server.crt")),
    minVersion: "TLSv1.2",
    requestTimeout: 30000,
    headersTimeout: 10000,
  }, serve).listen(config.https_port, loopback);
  http.createServer((req, res) => {
    if (!["GET", "HEAD"].includes(req.method)) return json(res, 426, { error: "Use HTTPS" });
    if (!req.url?.startsWith("/") || req.url.startsWith("//") || req.url.includes("\\"))
      return json(res, 400, { error: "Invalid request target" });
    // Redirect only the path. Never reflect a plaintext query string.
    res.writeHead(308, { Location: `https://localhost:${config.https_port}${req.url.split("?")[0]}` });
    res.end();
  }).listen(config.http_port, loopback);
}

startProxy();
