# Hikyu Bank V10 Part 2

Hikyu Bank is a loopback simulation using generated users, balances, transactions and support data. This submission builds on the uploaded `Hikyu_Bank_V10_Slim.zip`. It adds an HTTPS entry point, least-privilege runtime database access, a two-instance Saltcorn web tier, health and request telemetry, and a PostgreSQL ledger index. It retains the Week 12 payment-exception use case, local AI classification, independent human review, the audit receipt and the banking pages.

## Start the isolated demo

Use a new extraction. Install Node.js 22 or later with npm, Python 3.9 or later, a JDK 17 or later, Docker with Compose v2, Bash and OpenSSL with `req -addext` support. Chromium is needed for browser tests. The deployment scripts were verified on Linux. Ensure the Docker service is running and the app can reach the npm and Maven registries for the first setup.

```sh
python3 backend/prepare_v10.py --check
python3 backend/part2/deploy.py start
python3 backend/part2/deploy.py health
```

The supported browser entry is `https://localhost:8643/page/transactions`. Trust the generated **local CA certificate** at `private/tls/ca.crt` in a dedicated browser profile or local trust store to open this address. For CLI checks, point at that certificate explicitly.

```sh
curl --noproxy '*' --cacert private/tls/ca.crt https://localhost:8643/readyz
curl --noproxy '*' --cacert private/tls/ca.crt https://localhost:8643/metrics
```

The cleartext port `8680` redirects GET and HEAD paths to HTTPS and rejects writes. Saltcorn listens on `8597` and `8598`, Flowable on `8596` and PostgreSQL on `55616`. Every listener binds to loopback. TLS ends at the ingress, with local HTTP or PostgreSQL traffic behind it.

To use different ports, copy `backend/part2/local.example.json` to a local file, set six distinct unused ports and use `python3 backend/part2/deploy.py start --config /path/to/local.json` on the first run from a fresh extraction. Later starts reuse `private/part2-local.json`. Keep the project at its original extraction path. Its Docker Compose project and database volume are isolated by that path.

The first start generates secrets, synthetic sign-in credentials and a local CA under `private/`. View the `requester`, `service_agent`, `reviewer` and `supervisor` entries in `private/saltcorn-accounts.json` on the host. Use separate sessions for distinct roles. Use only synthetic descriptions and comments.

## Demonstrate Payment Exception Review

1. Sign in as the requester and open **Support**. Submit an owned synthetic transaction with the description `My transfer confirmation is missing and the payment receipt has not appeared`. The case enters `SERVICE_REVIEW` with model category `payment_tracking`.
2. Sign in as the service agent in a separate session. For that case, enter a synthetic comment and select **Continue to review**. Flowable creates the `PAYMENT_REVIEW` task assigned to the generated specialist.
3. Sign in as the supervisor in a separate session. Open the case, inspect **Payment review audit** and save **Complete** or **Reject**. The workflow records a decision and timestamp. It does not move money.
4. In the requester session, refresh the case and receipt. A different requester cannot read either record. To exercise manual referral, submit `qxz zzz xyz` and have the agent choose **Request payment specialist**. An ordinary card-access case takes the existing reviewer queue.

## Operate and test

```sh
# Check readiness and watch request/approval correlation locally.
python3 backend/part2/deploy.py health
tail -f private/edge.log private/web-1.log private/web-2.log

# Simulate one web replica stopping, then restore it.
python3 backend/part2/deploy.py stop-web --instance 1
python3 backend/part2/deploy.py health
python3 backend/part2/deploy.py start

# Install the pinned test runner after starting the app.
npm ci --prefix backend/v7/tests
bash backend/part2/verify.sh

# Stop this installation and retain its database volume.
python3 backend/part2/deploy.py stop
```

`/healthz` reports ingress liveness. `/readyz` requires at least one healthy web replica and the Flowable engine. Each web readiness probe queries PostgreSQL. `/metrics` exposes component states and process-local totals by route class and HTTP status. Health snapshots can lag for one probe interval. The ingress uses round-robin routing and can retry eligible reads after connection failure. It never replays a write. The Saltcorn replicas share PostgreSQL sessions and signing configuration. Flowable/H2, reconciliation and the optional relay worker run as single processes. PostgreSQL and the ingress are single points of failure in this local deployment.

Use the verify runner only against a disposable synthetic installation. It creates test cases and intentionally stops web-1 and Flowable at different points. It verifies certificates, role scope, owner isolation, application logs, failover and both old and new workflows. It also runs the three-query benchmark against a temporary table and prints actual measurements. Set `CHROMIUM_PATH` if Chromium is elsewhere. The suite can capture current 1440 × 1000 desktop evidence by setting `PART2_SCREENSHOTS` to an existing or creatable output directory. Curl, OpenSSL and Playwright API clients validate the local CA. The isolated scripted Chromium process uses a pin for this deployment's certificate key.

If the package runner has read-only home directories, point npm and Maven at writable task-local caches before startup and test installation. Set `npm_config_cache` for npm, `MAVEN_USER_HOME` for the Maven wrapper, and append `-Dmaven.repo.local=/absolute/writable/path` to `MAVEN_OPTS` for Maven artifacts.

The report records the controls and limits. Raw case descriptions, comments and PostgreSQL and H2 files are synthetic and are not application-encrypted at rest. Runtime secrets, cookies, CA signing keys, logs and databases belong in private local state and are excluded from this submission. External Google/Zapier, public deployment and federated identities are outside the local demo. Original Week 12 records are in [V10 test results](docs/V10_TEST_RESULTS.md). This submission's machine-readable benchmark and synthetic browser images are under [Part 2 evidence](docs/evidence/part2/).
