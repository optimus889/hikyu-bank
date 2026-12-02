# Hikyu Bank V10

[Version 10 Part 2 source ZIP](Hikyu_Bank_V10_Part2_Source.zip) includes the HTTPS entry point, role isolation, two Saltcorn replicas, and local verification scripts. Open the README in the archive for setup and testing instructions.

The [V10 source ZIP](Hikyu_Bank_V10_UI_Redesign.zip) contains the V10 Payment Exception Review, the redesigned Saltcorn banking interface, the reproducible setup and the paired Transactions screenshots. It builds on the supplied Version9.zip and includes the preserved V9 transaction filters, paging and independently dated CSV export.

## Run locally

Extract the ZIP into its own directory. Install Node.js 22+, npm, Python 3, JDK 17+ and Docker Compose, then run:

```sh
python3 backend/prepare_v10.py --check
python3 backend/prepare_v10.py
```

Open http://127.0.0.1:8597/page/transactions. Use a generated synthetic account from the local `private/saltcorn-accounts.json`. The ZIP's README documents roles, ports, configuration and test commands. The redesign guide includes before and after captures at 1440 × 1000 and 390 × 844.

The application was exercised in Chromium against local Saltcorn, PostgreSQL and Flowable. The verification records cover the two window sizes, transaction behavior, CSV, financial regressions, the payment review and controlled recovery. Live Zapier/Google and macOS runtime are outside the tested scope.

[SHA-256 checksum](SHA256SUMS.txt)
