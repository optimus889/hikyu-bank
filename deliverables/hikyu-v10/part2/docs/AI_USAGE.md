# AI use and authorship

Codex was the main AI coding assistant for the V9 work, and ChatGPT was used for a follow-up suggestion and the Active Filters extension (see the table). It inspected the available V8 checkout, drafted the use case before changing code, wrote the native UI and endpoint, adjusted the local packaging path and ran and reviewed the tests. The V9 additions, test scripts and documentation are AI-assisted. This record does not attribute the implementation, code review or tests to the student.

| Actual task or accurate prompt summary | Adopted work and verification |
| --- | --- |
| Inspect the attached project and prefer combined date, type and keyword filters if absent. Document the existing behavior and test requirements first. | Source inspection found a fixed latest-100 table and a separate CSV export. The initial repository archive exceeded the transfer limit. When the lean V8 source arrived, the assistant reviewed the uploaded code and recorded the use case on that exact baseline before applying the V9 changes. |
| Rebuild a real workflow in native HTML, CSS and JavaScript while keeping session permissions and the database. | The assistant reused the Transactions route and the signed-in Saltcorn session. It added an owner-scoped JSON read route using bound parameters, a static HTML template, CSS and a JS module. It used runtime schema inspection to choose UTC handling for PostgreSQL timestamps. |
| Validate real interaction, errors and a legacy flow while protecting data. | The assistant used Chromium and synthetic PostgreSQL fixtures. It exercised pagination, filter boundaries, no matches, denial, retry and CSV export. It used one browser-intercepted 503 to test recovery, then retried against the real API. |
| Provide reproducible files and a factual reflection. | The assistant preserved the uploaded Maven Wrapper and its license headers and checked the archive. It left the personal reflection for the student to write. |
| ChatGPT: how to return focus to the Keyword input after Clear filters. | ChatGPT suggested calling `focus()` on the Keyword field in the form's reset handler. Mingyu Fan applied it in `frontend/v9/transactions.js` and checked in the browser that the cursor returned to Keyword after clearing filters. |
| ChatGPT: add a summary of the applied filters to the Transactions page. | ChatGPT generated the Active Filters panel in `frontend/v9/transactions.html`, `.css` and `.js`. The team tested it with six browser checks recorded in [ACTIVE_FILTERS.md](ACTIVE_FILTERS.md). |

Alternatives considered and omitted: client-only filtering would miss rows outside the previous latest-100 view. A mock ledger would not exercise the real session or database. SQL wildcard matching was replaced in the design by literal substring matching so percent and underscore have no wildcard meaning. No new framework or runtime AI service was added. No measured productivity gain is claimed.

## External sources and retained tooling

No external code snippet was copied into the new filters or browser module. The Maven Wrapper shell script and distribution settings are retained from the project baseline for build use. The script carries the Apache Software Foundation notice and Apache License 2.0 terms. Existing Saltcorn, Flowable, PostgreSQL and Playwright dependencies retain their upstream notices and existing configuration. See [external sources](EXTERNAL_SOURCES.md).

## Student contribution

The student's hands-on work was the Clear filters focus change described in the table above, applied from a ChatGPT suggestion and checked manually in the browser. The main filtering feature, its tests and the automated verification runs were produced by Codex, as recorded above. The student's observations are in [MANUAL_REVIEW.md](MANUAL_REVIEW.md) and `Reflection.pdf`.

## Readability follow-up

Codex applied Prettier 3.6.2, Black 25.11.0 and google-java-format 1.28.0 to the authored V9 source. It reviewed the formatted HTML fragments for unintended tag changes and corrected a browser test helper that assumed a hidden CSRF input always existed. It rebuilt the local stack and reran the browser, banking, CSV and workflow checks documented in [V9_VERIFICATION.md](V9_VERIFICATION.md). The formatters were used as development tools and were not added to the application dependencies.

## Additional AI-assisted review (2026-11-20)
ChatGPT implemented five requested review changes: native date bounds, CSS variables, signed amount styling, revised help text, and an explicit error prefix. Direction is determined from signed cents because transfer types can contain both directions. These edits are AI-assisted, not evidence of independent student coding. Student review, personal wording, and runtime verification remain pending. The pre-existing reset-focus line was retained.

When these five changes were merged into the full V9 source (which already contained Active Filters), Claude made one consistency adjustment: the Active Filters border now uses the shared `--v9-border` variable. No other code was changed during the merge.
