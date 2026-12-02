const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  signDisplay: "exceptZero",
});

export function renderLedgerRows(body, rows, typeLabels) {
  const fragment = document.createDocumentFragment();
  for (const transaction of rows) {
    const { name, category, kind, date, amount_cents: cents } = transaction;
    const row = document.createElement("tr");
    row.insertCell().textContent = name ?? "—";
    row.insertCell().textContent = category ?? "—";

    const type = document.createElement("span");
    type.className = "bank-tag";
    if (kind === "income") type.classList.add("bank-tag-in");
    if (kind === "expense") type.classList.add("bank-tag-out");
    type.textContent = typeLabels.get(kind) ?? kind ?? "—";
    row.insertCell().append(type);

    row.insertCell().textContent = date ?? "—";
    const amount = row.insertCell();
    amount.textContent = currency.format(cents / 100);
    if (cents > 0) amount.classList.add("amount-in");
    if (cents < 0) amount.classList.add("amount-out");
    fragment.append(row);
  }
  body.replaceChildren(fragment);
}
