// Structured application events use only identifiers and bounded status codes.
const { randomUUID } = require("node:crypto");
const requestIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const statusCodes = new Set([400, 401, 403, 404, 409, 413, 429, 500, 502, 503]);

function safeFailureStatus(error) {
  return statusCodes.has(error.code) ? error.code : 500;
}

function workflowEvent(req, action, status, caseId) {
  const incomingId = req.get("X-Request-Id");
  const requestId = requestIdPattern.test(incomingId || "") ? incomingId : randomUUID();
  req.res.set("X-Request-Id", requestId);
  const event = {
    ts: new Date().toISOString(),
    event: "workflow_action",
    action, status,
    request_id: requestId,
    instance: process.env.HIKYU_WEB_INSTANCE || "standalone",
  };
  if (Number.isSafeInteger(caseId) && caseId > 0 && status < 400) event.case_id = caseId;
  console.log(JSON.stringify(event));
}

function healthRoute(db) {
  return {
    method: "get",
    url: "/hikyu-v10/healthz",
    callback: async (_req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        await db.query("SELECT 1 FROM public._sc_session LIMIT 1");
        res.json({ ready: true, instance: process.env.HIKYU_WEB_INSTANCE || "standalone" });
      } catch {
        res.status(503).json({ ready: false });
      }
    },
  };
}
module.exports = { workflowEvent, safeFailureStatus, healthRoute };
