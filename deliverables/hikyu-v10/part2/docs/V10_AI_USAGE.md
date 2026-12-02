# AI use in V10

| Use | Tool and task | Verification |
| --- | --- | --- |
| Development | Codex read the uploaded V9 source, compared existing stages, and implemented the policy, BPMN task, Saltcorn receipt and tests. The task was to add a genuine run-time AI-assisted workflow using the existing demo stack and preserve V9 behaviors. | Reviewed the actual process, executed the uploaded V9, ran the V10 workflow and checked the V9 regressions. |
| Run time | The inherited locally trained multinomial naïve Bayes classifier `synthetic-nb-v1` analyzes synthetic support descriptions. V10 uses its category and score in Flowable routing after agent confirmation. | Fresh browser test invoked the real local model, observed `payment_tracking`, and verified the exact assignee. A controlled classifier process failure proved manual triage and explicit referral. |
| Reporting | Codex assembled the English Markdown and Word report from fresh outputs and the reviewed source. | Tests are described by environment and scope. Prior V9 reports are historical. |

The model runs locally with synthetic inputs and outputs a recommendation. The service agent and specialist make the review decisions. The model is small, English-only and trained on synthetic examples. A high score does not establish fraud, creditworthiness or payment correctness. The sample threshold would require calibration and oversight before broader use. Real external AI, Google, Zapier and multi-person operation were outside this run. No new third-party application dependency was introduced.
