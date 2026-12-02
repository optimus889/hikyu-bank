> Historical Week 12 UI record, 23 November 2026. The submission retains desktop screenshots.

# Hikyu Bank V10 UI redesign

## Scope

The immediate baseline is the intact `Hikyu_Bank_V10.zip` derived from the supplied `Version9.zip`. V10's payment exception model, Flowable task, Saltcorn role checks and persisted audit remain available. The source was changed in a separate extraction. Palette, spacing, typography and surface roles use shared native CSS. The navigation highlights the current page and keeps Saltcorn's role-aware account actions in the Account menu.

The Transactions workspace puts inclusive UTC dates, type and keyword in one search form. The CSV form is separate and keeps its own dates. On desktop both forms are visible together. On narrow screens the statement panel initially folds under its own keyboard-operable heading. The ledger uses text labels for transaction type, signed and right-aligned amounts, and a scrollable region with the Amount column pinned on narrow screens. The Active Filters summary, loading and error feedback, pager and Clear filters focus behavior are retained.

Account overview and cards use a single grouped balance surface. Pay & Transfer uses a selected-method navigation and the same fields on its confirmation page. Settings and support use the common title and input styles. The support section includes the native Support Inbox, case synchronization and V10's Payment Review Audit.

## File map

| File | Responsibility |
| --- | --- |
| `frontend/ui/shell.cjs` | Shared navigation, page titles, standalone screen wrapper and installation of generated page layout blocks. |
| `frontend/ui/shell.js` | Mobile navigation disclosure and native Saltcorn account menu placement. |
| `frontend/ui/bank.css` | Shared design tokens and responsive component rules. |
| `frontend/ui/ledger.js` | Display of transaction cells, labelled types and signed amounts. |
| `frontend/v9/transactions.*` | Transactions markup, page-specific styling and the existing filter controller. |
| `frontend/banking-view.js`, `frontend/common.cjs` | Presentation of existing banking and support data and forms. |
| `backend/v8/setup-v8.cjs`, `backend/v10/ui-assets.cjs` | Installation of the Saltcorn presentation layout and delivery of static assets. |
| `backend/v10/review-audit.cjs` | Shared layout for the existing V10 audit response. |

Existing business queries, session permissions, workflow policy, financial handlers and database schema were retained. A static asset route serves the added CSS and browser modules. The existing SQL-backed transaction endpoint and CSV handler are used by the browser tests.

## Reproduce

Start a separate V10 demo with the instructions in the [README](../README.md). Install the pinned browser-test dependency and run the following with Chromium. The inherited CSV regression expects Chromium at `/usr/bin/chromium`; the UI suites also accept `CHROMIUM_PATH`.

```sh
npm ci --prefix backend/v7/tests
export NODE_PATH="$PWD/backend/v7/tests/node_modules"
node backend/v10/tests/ui-redesign.cjs
V9_TEST_WIDTH=1440 V9_TEST_HEIGHT=1000 node backend/v9/tests/transactions.cjs
V9_TEST_WIDTH=390 V9_TEST_HEIGHT=844 node backend/v9/tests/transactions.cjs
node backend/saltcorn/test_csv.cjs
node backend/v10/tests/payment-review.cjs
```

For a fresh comparison, start the original and redesigned V10 demos in separate folders and ports. The capture script signs in with the demo requester and loads the same eight synthetic PostgreSQL transactions, filtered to November 21, 2026, in both environments. Use disposable demo databases. The script removes the rows it inserted.

For example, configure the following ports in the newly extracted redesign while the original
V10 is running on its default ports.

```sh
mkdir -m 700 private
(umask 077; printf '%s\n' '{"app_port":8697,"workflow_port":8696}' > private/v8-runtime.json)
V6_DB_PORT=55626 python3 backend/prepare_v10.py
```

```sh
node backend/v10/tests/ui-capture.cjs /path/to/original/V10 before /path/to/output
node backend/v10/tests/ui-capture.cjs "$PWD" after /path/to/output
```

## Same-size Transactions comparison

| Viewport | Original V10 | Redesigned V10 |
| --- | --- | --- |
| 1440 × 1000 | [Before](evidence/ui/before-desktop.png) | [After](evidence/ui/after-desktop.png) |

## Verification results

November 23, 2026. Linux, Chromium 155 with Playwright 1.62.1, Saltcorn, Docker PostgreSQL
and local Flowable. Both browser widths used the running application and generated users.

| Run | Observed result |
| --- | --- |
| Clean V10 setup | Saltcorn and Flowable ready; 6 Flowable build tests passed. |
| UI checks at both comparison sizes | Both passed. Followed the main links and support subnavigation; opened the native account menu; checked one heading, page width, amount formatting, keyboard focus, empty results, downloaded the independent CSV, and reached a real payment confirmation screen. |
| V9 transaction suite at both sizes | 9 checks passed at each size. Covers combined filters, paging, bad dates, data isolation, an injected HTTP 503 followed by retry against the real endpoint, empty results and keyboard order. |
| Financial and workflow regressions | 5 CSV checks, 14 banking checks, 8 payment-review browser checks, 3 recovery checks, 9 workflow HTTP tests and 15 UI unit tests passed. |
| Other browsers and external platforms | Safari, macOS runtime and live Zapier/Google were not exercised. |

The browser suite verifies the real CSV download and form submission. The payment confirmation
check stops at the confirmation screen. The inherited banking suite uses synthetic financial
operations in the isolated demo.

[Selected verification output](evidence/ui/verification.txt)
