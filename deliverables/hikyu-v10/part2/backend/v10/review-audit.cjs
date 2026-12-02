const { e, time } = require("../../frontend/common.cjs");
const { heading, pageDocument } = require("../../frontend/ui/shell.cjs");

const { workflowEvent } = require("../part2/telemetry.cjs");

const path = "/hikyu-v10/review-audit";
const auditLink = (id) => `<p><a href="${path}?case=${e(id)}">Payment review audit</a></p>`;

function document(body) {
  return pageDocument(
    "Payment review audit",
    "support-requests",
    heading("Payment review audit", "Review the recorded routing, assignment and decision.") +
      `<section class="bank-surface bank-receipt">${body}</section>
       <p class="bank-notes"><a href="/page/support-requests">Back to Transaction Support Review</a></p>`,
  );
}

function receipt(row, audit) {
  const caseLabel = `<p>Case <strong>${e(row.business_id)}</strong></p>`;
  if (!audit.routed) return caseLabel + "<p>No payment specialist was assigned.</p>";
  const { routing } = audit;
  const reason =
    routing.reason === "agent_referral" ? "Service agent referral" : "AI-assisted payment tracking";
  const decision = { complete: "Completed", reject: "Rejected" }[audit.decision] ?? "Pending";
  const model =
    routing.ai_status === "succeeded"
      ? `${e(routing.ai_category)} · ${e(routing.ai_model)} · confidence ${e(routing.ai_confidence)}`
      : e(routing.ai_status);
  return `${caseLabel}
  <dl data-payment-audit>
    <dt>Routing reason</dt><dd>${e(reason)}</dd>
    <dt>Policy</dt><dd>${e(routing.policy)}</dd>
    <dt>Service agent</dt><dd>${e(routing.agent)}</dd>
    <dt>Model result</dt><dd>${model}</dd>
    <dt>Assigned specialist</dt><dd>${e(audit.assignee)}</dd>
    <dt>Assigned at</dt><dd>${time(audit.assigned_at)}</dd>
    <dt>Specialist decision</dt><dd>${e(decision)}</dd>
    <dt>Decided at</dt><dd>${time(audit.decided_at)}</dd>
  </dl>`;
}

function auditRoute(db, integration) {
  return {
    method: "get",
    url: path,
    callback: async (req, res) => {
      res.set("Cache-Control", "private, no-store");
      let caseId;
      let knownAccess = false;
      const send = (status, body) => {
        workflowEvent(req, "read_audit", status, caseId);
        return res.status(status).type("html").send(document(body));
      };
      try {
        const actor = integration.actor(req.user);
        const id = typeof req.query.case === "string" ? Number(req.query.case) : NaN;
        if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647)
          return send(400, "<p>Provide a valid case number.</p>");
        const { rows: [row] } = await db.query(
          'SELECT owner_id, business_id, process_instance_id, state, "current_role" FROM support_requests WHERE id=$1',
          [id],
        );
        const owner = row?.owner_id === req.user.id;
        const currentStaff =
          row?.current_role === actor.key &&
          row.state !== "PAYMENT_REVIEW" &&
          ["service_agent", "reviewer", "supervisor"].includes(actor.key);
        knownAccess = owner || currentStaff;
        const unavailable = "<p>This case audit is unavailable.</p>";
        if (!row || (!owner && !currentStaff && actor.key !== "supervisor"))
          return send(404, unavailable);
        if (!row.process_instance_id)
          return owner || currentStaff
            ? send(200, "<p>The workflow record is pending. Refresh to try again.</p>")
            : send(404, unavailable);
        const audit = await integration.wf(
          "/requests/" + encodeURIComponent(row.process_instance_id) + "/review-audit",
        );
        if (!owner && !currentStaff && audit.assignee !== `sc-user-${req.user.id}`)
          return send(404, unavailable);
        caseId = id;
        return send(200, receipt(row, audit));
      } catch (error) {
        if (error.code === 401)
          return send(401, '<p><a href="/auth/login">Sign in</a> to view a case audit.</p>');
        if (error.code === 403)
          return send(403, "<p>This account does not have access to case audits.</p>");
        if (!knownAccess) return send(404, "<p>This case audit is unavailable.</p>");
        return send(503, "<p>Payment review audit is temporarily unavailable. Refresh to try again.</p>");
      }
    },
  };
}

module.exports = { auditLink, auditRoute };
