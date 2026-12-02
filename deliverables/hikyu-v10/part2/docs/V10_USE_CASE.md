# V10 use case — Payment Exception Review

A customer cannot find a synthetic payment receipt. The customer signs in and submits a support case against an owned transaction. The existing local classifier predicts the support category. A service agent checks context and decides whether to continue, return or reject. When the agent continues and the current model result is sufficiently strong for payment tracking, Flowable routes the case to a named Saltcorn supervisor identity as a payment exception. A service agent can also explicitly request the specialist path. Ordinary cases continue to the reviewer group.

## Acceptance criteria

- The actual local model and BPMN execute on a new Saltcorn submission. Automatic routing requires `payment_tracking`, model confidence ≥0.90 and at least three known tokens. The score is a demo routing signal.
- The agent retains return, reject and continue. A failed model first uses the inherited manual triage task. The agent may then explicitly request a specialist.
- Only the named specialist can finish the new task, with a human decision and a comment. A wrong actor, missing CSRF token or stale sequence cannot complete the task.
- A case owner can read a routing receipt and the assigned specialist can read it during and after review via its case URL. Another requester cannot read it. Flowable history supplies the actual assignment and decision facts. The receipt excludes the request description and reviewer comment.
- PostgreSQL shows the persistent case stage and terminal result. Existing V9 sign-in, data isolation, combined filters, pagination, CSV and focus behavior remain available. Account balances and transaction rows are unaffected by support decisions.
- A temporarily unavailable audit service shows a retryable status. External Google/Zapier setup remains optional and disabled in the local demo.
