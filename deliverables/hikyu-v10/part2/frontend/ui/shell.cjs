const { e } = require("../common.cjs");

const assets = "/hikyu-ui";
const pages = {
  overview: "Overview",
  transactions: "Transactions",
  "pay-transfer": "Pay & Transfer",
  "accounts-cards": "Accounts & Cards",
  insights: "Insights",
  "support-requests": "Support",
  settings: "Settings",
  "demo-tools": "Demo Tools",
};
const support = new Set(["support-inbox", "case-synchronization"]);

function header(page) {
  const links = Object.entries(pages).map(([slug, label]) => {
    const current =
      page === slug
        ? ' aria-current="page"'
        : slug === "support-requests" && support.has(page)
          ? ' aria-current="location"'
          : "";
    return `<a href="/page/${slug}"${current}>${e(label)}</a>`;
  });
  return `
    <link rel="stylesheet" href="${assets}/bank.css">
    <script type="module" src="${assets}/shell.js"></script>
    <header class="bank-shell" data-bank-shell>
      <div class="bank-bar bank-width">
        <a class="bank-brand" href="/page/overview">
          <span class="bank-mark" aria-hidden="true">H</span>
          <span>Hikyu<span class="bank-brand-light"> Bank</span></span>
        </a>
        <button class="bank-menu-toggle" data-bank-menu type="button" aria-controls="bank-primary" aria-expanded="true" hidden>Menu</button>
        <nav class="bank-primary" id="bank-primary" aria-label="Banking">
          ${links.join("")}
        </nav>
        <details class="bank-account" data-bank-account hidden>
          <summary>Account</summary>
          <div data-bank-native-menu></div>
        </details>
      </div>
    </header>`;
}

function heading(title, description) {
  return `<header class="bank-heading">
    <h1>${e(title)}</h1>
    <p>${e(description)}</p>
  </header>`;
}

const footer = '<footer class="bank-footer bank-width">Hikyu Bank · Synthetic demo</footer>';

function pageDocument(title, page, content) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${e(title)} | Hikyu Bank</title>
  </head>
  <body class="bank-standalone">
    ${header(page)}
    <main class="bank-view bank-width">${content}</main>
    ${footer}
  </body>
</html>`;
}

function isGeneratedChrome(part) {
  if (part.type !== "blank" || typeof part.contents !== "string") return false;
  const html = part.contents;
  return (
    html.includes('class="v6-nav"') ||
    html.includes("Hikyu Bank · Simulation only") ||
    html.includes(".v6-panel{border:1px solid #c9dbee") ||
    html.includes("data-bank-shell") ||
    html.includes('class="bank-footer') ||
    html.startsWith('<p><a href="/page/support-inbox">Support Inbox</a> ·')
  );
}

async function install(Page) {
  for (const slug of [...Object.keys(pages), ...support]) {
    const page = Page.findOne({ name: slug });
    if (!Array.isArray(page?.layout?.above)) continue;
    const content = page.layout.above
      .filter((part) => !isGeneratedChrome(part))
      .map((part) => {
        if (
          slug !== "support-requests" ||
          part.type !== "blank" ||
          !String(part.contents).includes('v6-title">Transaction Support Review')
        )
          return part;
        return {
          ...part,
          contents: `<div class="bank-view bank-width bank-intro">${heading(
            "Transaction Support Review",
            "Request help with a transaction and follow its review.",
          )}</div>`,
        };
      });
    await Page.update(page.id, {
      layout: {
        ...page.layout,
        above: [
          { type: "blank", contents: header(slug), block: true },
          ...content,
          { type: "blank", contents: footer, block: true },
        ],
      },
    });
  }
}

module.exports = { heading, install, pageDocument };
