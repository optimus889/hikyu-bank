# Active Filters extension

## What it does
The Transactions page shows an **Active Filters** panel above the results. It lists the date, type and keyword filters that were applied with **Apply filters** (edits that have not been applied are not shown), the current page, and how many rows that page shows. It does not show a total across all pages. Keywords are written with `textContent`, so they are never interpreted as HTML.

Changed files: `frontend/v9/transactions.html`, `frontend/v9/transactions.css` and `frontend/v9/transactions.js`. The filtering API and database query are unchanged.

## AI disclosure
ChatGPT generated the Active Filters HTML, CSS and JavaScript on November 18, 2026, at the team's request. The team reviewed it and tested it in the browser. It is not described as hand-coded work.

## How to test
Start the application with `python3 backend/prepare_v9.py`, sign in with the generated demo requester and open Transactions.

| # | Check | Expected result | Team result |
|---|---|---|---|
| 1 | Initial display | Panel shows “No filters applied.” and page 1 information. | Pass |
| 2 | Combined search | After applying Expense and a keyword, the panel lists both. | Pass |
| 3 | Date range and pagination | The panel shows both dates; after Next it shows page 2. | Pass |
| 4 | Clear filters | Panel returns to “No filters applied.” and the fields reset. | Pass |
| 5 | No matches | An unmatched keyword shows the empty-result message. | Pass |
| 6 | Responsive layout | At narrow or mobile width the panel and form remain usable. | Pass |

## Automated checks
The packaged JavaScript passes `node --check`. The automated browser and API results in [V9_VERIFICATION.md](V9_VERIFICATION.md) were recorded before this extension was added and were not rerun for it.
