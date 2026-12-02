# Student manual review and verification record

**Status:** Recorded. This file lists only the checks a student performed by hand; automated results are in [V9_VERIFICATION.md](V9_VERIFICATION.md).

## Recorded student action (from project report)
- **Contributor:** Mingyu Fan
- **Change:** Updated the Clear filters handler to return keyboard focus to the Keyword input after resetting filters.
- **Reason:** Improve usability by making it easier to start a new search.
- **Implementation evidence:** `frontend/v9/transactions.js` includes `form.elements.namedItem("q").focus();` in the reset handler.
- **Reported observation:** Mingyu checked in a browser that the cursor returned to Keyword after clearing filters. This is a student-reported observation, not a new test performed while preparing this package.

## AI assistance disclosure
Codex inspected the Version 8 code, drafted the primary V9 filtering implementation and tests, and executed automated checks documented in `V9_VERIFICATION.md`. ChatGPT suggested the focus improvement. The student did not independently implement the main filtering feature. Do not characterize AI-produced work as manual development.

## Scope of student verification
The student's manual check covered the Clear filters focus behavior only. Combined filters, invalid date ranges, empty results, pagination, owner isolation and error recovery were verified by the automated Codex runs recorded in `V9_VERIFICATION.md`, not by a separate student test.

## Comparison of manual and AI-assisted development
AI assistance was used for the bulk of the implementation and for test generation. The documented hands-on edit was narrower: the reset-handler focus behavior, verified by a student in the browser. No reliable manual-versus-AI development-time measurements were recorded, so no speed comparison is claimed. This evidence does not establish that the main feature was first built manually as Step 2 of the assignment requests.

## Active Filters browser checks
The team completed six browser checks on the ChatGPT-generated Active Filters panel, and all six passed: initial display, combined search, date range and pagination, Clear filters, no matches and narrow layout. The steps and expected results are in [ACTIVE_FILTERS.md](ACTIVE_FILTERS.md).

## Review updates applied from ChatGPT code (verification pending)
The team applied five ChatGPT-provided changes: native date bounds, CSS color variables, signed amount styling, revised help text and an `Error:` prefix. This code is AI-provided, not independent student coding. Record each check below after performing it in the browser.

- [ ] Date picker bounds work in both directions, and Clear filters removes them.
- [ ] Existing colors are unchanged; positive amounts show `+`, negative amounts show `-`, zero shows no sign.
- [ ] The help sentence has been rewritten in the student's own words and still mentions name/category matching and UTC dates.
- [ ] A reversed date range shows `Error: End date must be on or after start date.` and moves focus to End date.
- [ ] `node backend/v9/tests/transactions.cjs` still passes 9 checks.

Observed results and the name of the person who checked them:
