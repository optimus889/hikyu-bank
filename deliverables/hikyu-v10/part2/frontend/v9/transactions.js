import { renderLedgerRows } from "/hikyu-ui/ledger.js";

const panel = document.querySelector(".v9-transactions");
const form = panel.querySelector(".v9-filters");
const status = panel.querySelector("#v9-status");
const activeSummary = panel.querySelector("#v9-active-summary");
const activeCount = panel.querySelector("#v9-active-count");
const errorMessage = panel.querySelector("#v9-error");
const retry = panel.querySelector("[data-retry]");
const previous = panel.querySelector("[data-prev]");
const next = panel.querySelector("[data-next]");
const navigation = panel.querySelector(".v9-pagination");
const table = panel.querySelector("table");
const body = table.tBodies[0];
const statement = panel.querySelector(".v9-statement");
const narrowLayout = window.matchMedia("(max-width: 710px)");

function syncStatementLayout({ matches }) {
  statement.open = !matches;
}
syncStatementLayout(narrowLayout);
narrowLayout.addEventListener("change", syncStatementLayout);
const typeLabels = new Map(
  [...form.elements.type.options].map((option) => [option.value, option.text]),
);
let activeRequest;
let filters = new URLSearchParams();
let page = 1;

// Active Filters (generated with ChatGPT): summarize only the applied filters.
// Use textContent so user-entered keywords are never interpreted as HTML.
function renderActiveFilters() {
  const parts = [];
  const from = filters.get("from");
  const to = filters.get("to");
  const type = filters.get("type");
  const keyword = filters.get("q")?.trim();
  if (from) parts.push(`From: ${from}`);
  if (to) parts.push(`To: ${to}`);
  if (type) parts.push(`Type: ${typeLabels.get(type) ?? type}`);
  if (keyword) parts.push(`Keyword: ${keyword}`);
  activeSummary.textContent = parts.length ? parts.join(" · ") : "No filters applied.";
  activeCount.textContent = `Page ${page} · Loading transactions…`;
}

// AI-assisted review item 5: identify errors with text as well as color.
function showError(message, recoverable) {
  errorMessage.textContent = `Error: ${message}`;
  errorMessage.hidden = false;
  retry.hidden = !recoverable;
  status.textContent = "";
  activeCount.textContent = `Page ${page} · Results unavailable.`;
}

async function load() {
  activeRequest?.abort();
  renderActiveFilters();
  const controller = new AbortController();
  activeRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 10000);
  errorMessage.hidden = retry.hidden = table.hidden = navigation.hidden = true;
  form.elements.to.removeAttribute("aria-invalid");
  const from = filters.get("from");
  const to = filters.get("to");
  if (from && to && from > to) {
    clearTimeout(timeout);
    form.elements.to.setAttribute("aria-invalid", "true");
    showError("End date must be on or after start date.", false);
    form.elements.to.focus();
    return;
  }
  const query = new URLSearchParams(filters);
  query.set("page", String(page));
  status.textContent = "Loading transactions…";
  try {
    const response = await fetch(`/hikyu-v9/transactions?${query}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (activeRequest !== controller) return;
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      if (activeRequest !== controller) return;
      showError(
        data.error || "Transactions could not be loaded. Try again.",
        response.status >= 500,
      );
      return;
    }
    const data = await response.json();
    if (activeRequest !== controller) return;
    renderLedgerRows(body, data.rows, typeLabels);
    table.hidden = data.rows.length === 0;
    navigation.hidden = page === 1 && !data.hasNext;
    previous.disabled = page === 1;
    next.disabled = !data.hasNext;
    activeCount.textContent = `Page ${data.page} · ${data.rows.length} ${data.rows.length === 1 ? "transaction" : "transactions"} shown${data.hasNext ? " · More pages available" : ""}.`;
    status.textContent = data.rows.length
      ? `Page ${data.page} · ${data.rows.length} ${data.rows.length === 1 ? "transaction" : "transactions"} shown.`
      : "No transactions match these filters.";
  } catch {
    if (activeRequest === controller) {
      showError("Transactions could not be loaded. Check your connection and retry.", true);
    }
  } finally {
    clearTimeout(timeout);
  }
}

// AI-assisted review item 1: native date constraints; load() retains its validation.
const fromInput = form.elements.from;
const toInput = form.elements.to;
function syncDateBounds() {
  toInput.min = fromInput.value;
  fromInput.max = toInput.value;
}
fromInput.addEventListener("change", syncDateBounds);
toInput.addEventListener("change", syncDateBounds);
form.addEventListener(
  "invalid",
  (event) => {
    if (fromInput.value && toInput.value && fromInput.value > toInput.value) {
      event.preventDefault();
      toInput.setAttribute("aria-invalid", "true");
      showError("End date must be on or after start date.", false);
      toInput.focus();
    }
  },
  true,
);
syncDateBounds();
form.addEventListener("submit", (event) => {
  event.preventDefault();
  filters = new URLSearchParams(new FormData(form));
  page = 1;
  void load();
});
form.addEventListener("reset", () => {
  fromInput.removeAttribute("max");
  toInput.removeAttribute("min");
  filters = new URLSearchParams();
  page = 1;
  void load();
  form.elements.namedItem("q").focus();
});
previous.addEventListener("click", () => {
  page -= 1;
  void load();
});
next.addEventListener("click", () => {
  page += 1;
  void load();
});
retry.addEventListener("click", () => {
  void load();
});
void load();
