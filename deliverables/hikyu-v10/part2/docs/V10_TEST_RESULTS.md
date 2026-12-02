# V10 test results

Run date: November 23, 2026. Test environment: Linux, Node 24.22.1, npm 11.9.0, Python 3.12.14, JDK 21.0.8, Docker Engine 29.9.2 with Compose 2.40.3, Chromium 155 and Playwright 1.62.1. The fresh baseline and V10 ran with separate loopback ports, private state and PostgreSQL containers. All application users, transactions and review inputs were synthetic. One operator used distinct role sessions.

| ID | Procedure | Expected | Observed | Result |
| --- | --- | --- | --- | --- |
| B1 | Extract the uploaded `Version9.zip`, run `prepare_v9.py`, open login and engine health | Saltcorn and Flowable respond | Both returned 200. Six Flowable build tests passed. | Pass |
| B2 | Run V9 transaction and CSV suites against V9 | Owner-only queries, combined filters, pages and CSV are correct | 9 transaction checks and 5 CSV checks passed. | Pass |
| T1 | Submit missing payment receipt, continue as service agent | Real classifier result yields named payment specialist | `payment_tracking` on the live model, then `PAYMENT_REVIEW` with the exact generated Saltcorn supervisor identity. | Pass |
| T2 | Open audit as owner, unrelated requester, ordinary reviewer, unauthenticated browser and wrong engine caller | Only authorized readers receive the minimised receipt | Owner 200, unrelated requester/reviewer 404, anonymous 401, direct non-connector 403. | Pass |
| T3 | Try the payment task with same-role alternative identity, ordinary reviewer, stale version and no Saltcorn CSRF token | All are denied and the case remains open | 403 for each wrong identity, 409 for stale sequence; the CSRF request was rejected. Case stayed in `PAYMENT_REVIEW`. | Pass |
| T4 | Finish as named specialist, refresh and load audit as owner and specialist | PostgreSQL persists completion; Flowable records decision and real timestamps | `COMPLETED`, assignment time unchanged, completion time available; both authorized sessions can read the receipt. | Pass |
| T5 | Submit ordinary card-access case and continue | Existing independent-reviewer path works | Reached `REVIEWER_REVIEW`, then completed by the regular reviewer. | Pass |
| T6 | Submit unclassified text, refer manually, reject as specialist | Manual policy has its own reason and supports rejection | `agent_referral` with `unclassified`, then `REJECTED`. | Pass |
| T7 | Compare accounts and ledger before and after browser procedures | No financial mutations | Account balances and all transaction rows compared equal. | Pass |
| T8 | Apply a Keyword, inspect Active Filters and click Clear filters | Filter clears and Keyboard focus returns to Keyword | Active Filters reset; the Keyword input was the active element. | Pass |
| F1 | Stop only the V10 Flowable process while Saltcorn remains up | Retryable audit error and persistent business state | The audit returned 503 with refresh guidance; PostgreSQL still held the completed state. | Pass |
| F2 | Start the same Flowable data with a controlled classifier that exits with code 2 | Existing manual triage branch; explicit specialist referral possible | Real Flowable opened `manualTriage`, then `agentReview` and `paymentReview`. The receipt recorded `failed` and `agent_referral`. | Pass |
| F3 | Restore normal launcher and query the previous receipt and a new description | Receipt survives restart and the real classifier resumes | Audit payload matched exactly; new request classified as `payment_tracking`. | Pass |
| R1 | Run inherited transaction and CSV tests on V10 | V9 functionality remains usable | 9 browser/API checks plus 5 CSV checks passed. | Pass |
| R2 | Run existing Flowable Maven, workflow HTTP and progress/UI unit suites | Ordinary branches and state rendering remain stable | 6 Maven/Flowable tests, 9 HTTP tests and 15 renderer/contract tests passed; the last count includes the new progress stage. | Pass |
| X1 | Live Zapier, Google and public hosting | Separate external setup and authorization | Local relay remained disabled. | Not tested |
| X2 | macOS runtime and participation by different people | Separate runs on the target Mac and with different operators | Browser tests used synthetic roles in isolated local sessions on Linux. | Not tested |
| X3 | Remove or duplicate the configured specialist identity | Workflow keeps agent task open with 503 | Defensive code inspected. This fault was not injected. | Not tested |

## Evidence

- [Payment Review Audit screenshot](evidence/Payment_Review_Audit.png) captures a completed synthetic case in Chromium.
- [Selected run output](evidence/V10_Verification.txt) records suite outcomes with synthetic test names and aggregate results. Full runtime logs, credentials, financial dumps and local workflow databases stay outside the release.
- The 503 and classifier failure were deliberate test inputs in the isolated demo. Saltcorn, Flowable and PostgreSQL executed the real logic; no external platform test is implied.
