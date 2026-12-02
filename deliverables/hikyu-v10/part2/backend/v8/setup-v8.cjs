const { init, db, state, Page } = require("../saltcorn/sdk.cjs");
const { install } = require("../../frontend/ui/shell.cjs");
(async () => {
  await init();
  await state.getState().setConfig("site_name", process.env.HIKYU_SITE_NAME || "Hikyu Bank V8");
  await install(Page);
  await db.close();
  console.log("Application title set; business schema and workflow unchanged.");
})().catch(() => {
  console.error("V8 setup failed. Inspect private local logs.");
  process.exit(1);
});
