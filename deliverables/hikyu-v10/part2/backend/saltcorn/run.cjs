Object.assign(process.env, require("../v8/runtime.cjs").environment());
const fs = require("fs"),
  path = require("path"),
  { spawnSync } = require("child_process");
const cfg = JSON.parse(
  fs.readFileSync(
    require("path").resolve(__dirname, "../..", process.env.HIKYU_RUNTIME_DB === "1" ? "private/part2-db.json" : "private/saltcorn-env.json"),
    "utf8",
  ),
);
const result = spawnSync(
  path.join(__dirname, "node_modules/.bin/saltcorn"),
  process.argv.slice(2),
  { env: { ...process.env, ...cfg }, stdio: "inherit" },
);
process.exit(result.status ?? 1);
