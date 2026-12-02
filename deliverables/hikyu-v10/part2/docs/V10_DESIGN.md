# V10 implementation and comparison

## Baseline inspection

The sole source baseline was the uploaded `Version9.zip`, SHA-256 `43a90dcd3b9b5e8021bf26a1327bdccbd4fd411d228cf6823028dd5601361aed`. The archive contains native Saltcorn views and session handling, PostgreSQL business data, Flowable 7.1.0 with persistent local H2 workflow history, a synthetic naïve Bayes classifier and an optional V7 Google/Zapier relay. The V9 report describes the Active Filters panel and keyboard focus review. Its inherited reference to `Reflection.pdf` could not be resolved in the uploaded archive. The V9 archive is kept separately. V10's README links to the V9 report that was supplied.

| Area | V9 | V10 |
| --- | --- | --- |
| Intake | Saltcorn session, owned transaction check and support case | Same entry and ownership rules. The enhanced native view shows the review audit link. |
| Initial AI | Small local classifier predicts a category and stores a result; failed calls go to manual triage | Same packaged model runs at submission. New versioned workflow policy uses the validated result after a human requests continuation. |
| Independent review | Agent continues to a reviewer group; overdue group reviews can reach a supervisor | Eligible payment cases take a separate Flowable task with the generated supervisor identity as named assignee. Manual referral is available from agent review. Ordinary review and its timer remain in the BPMN. |
| Evidence | Latest case projection and optional external outcomes | A receipt reads routing facts and real task assignment/completion times from Flowable history. The business projection is still stored in PostgreSQL. |
| Transactions | Owner-scoped filtering, Active Filters, pagination, CSV export and focus after clearing | The V9 transaction code and inherited CSV handler are retained and covered by regression checks. |

## Platform steps and policy

1. Saltcorn renders the native page and validates the owner, session and CSRF token. The existing plugin creates the PostgreSQL support record and calls the loopback connector.
2. Flowable runs the Python multinomial naïve Bayes model. The model uses the synthetic description, not amounts, account identifiers or external services. For `Continue to review`, the policy requires `payment_tracking`, score ≥0.90 and at least three known tokens. A service agent can explicitly request the specialist route regardless of model output. This is a versioned demo policy. The model score has not been calibrated for production risk assessment.
3. A BPMN conditional sequence flow starts `paymentReview`, assigns the configured generated Saltcorn supervisor identity, and projects `PAYMENT_REVIEW`. If the supervisor identity is missing or ambiguous, the routing call returns a retriable 503 before task completion. For this demo, setup provisions a single named specialist. The route enforces both the supervisor role and the exact task assignee. The engine still checks task version and independent review.
4. After a human completes or rejects the task, the ordinary terminal state and synchronization boundary apply. The workflow reviews a request. It cannot execute a payment, reversal or balance update.
5. The read-only receipt is served through the Saltcorn plugin. It checks the signed-in case owner, authorized staff for the current stage, or the named specialist. It uses the connector to retrieve real task creation/end timestamps and receipt fields from engine history. It shows policy version, reason, agent, AI category/model/score when available, assignee and decision. It omits the request body and reviewer comment. A retryable 503 is shown during an engine outage.

This use case demonstrates human control over risk-sensitive routing, separation of duties, explicit task assignment, versioned policy, and auditable outcomes across two stores. Scope is a single-node synthetic demo. The receipt is based on persisted platform history. It has no independent tamper-evident storage or retention policy. The specialist task has no new SLA timer. The existing SLA for ordinary reviewer tasks is unchanged.

## Key implementation files

- `backend/workflow/src/main/resources/transaction-support.bpmn20.xml` — conditional branch and named user task.
- `backend/workflow/src/main/java/demo/WorkflowServer.java` — routing policy, assignee enforcement and audit receipt from history.
- `backend/saltcorn/integration.cjs` — new business-stage projection.
- `backend/saltcorn/hikyu-plugin/index.js`, `backend/v10/review-audit.cjs`, `frontend/progress.cjs` — native actions, access-controlled receipt and progress.
- `backend/prepare_v10.py`, `backend/prepare_v9.py`, `backend/openapi.yaml` — isolated launcher and local API contract.
- `backend/v10/tests/` — browser, authorization, outage and model-failure verification.
