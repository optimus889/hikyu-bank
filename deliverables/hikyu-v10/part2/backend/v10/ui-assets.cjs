const path = require("node:path");
const root = path.resolve(__dirname, "../../frontend/ui");

module.exports = [
  ["bank.css", "text/css"],
  ["shell.js", "text/javascript"],
  ["ledger.js", "text/javascript"],
].map(([file, type]) => ({
  method: "get",
  url: "/hikyu-ui/" + file,
  callback: (_req, res) => res.type(type).sendFile(path.join(root, file)),
}));
