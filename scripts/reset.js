// npm run reset - wipes the DEVELOPMENT database and seeds it again. It refuses to run in production
// and needs an explicit --yes, so production data can never be deleted by accident (T-09).
const config = require("../config");
const database = require("../db/supabase");
const { runSeed } = require("../db/bootstrap");

async function main() {
  if (config.isProduction || process.env.ALLOW_RESET === "false") {
    throw new Error("Refusing to reset: NODE_ENV=production. The reset command only works on a development database.");
  }
  if (!process.argv.includes("--yes")) {
    throw new Error(`This deletes ALL data in ${config.supabase.url}. Run again as: npm run reset -- --yes`);
  }
  database.assertConfigured();
  const names = await database.collectionNames();
  const deleted = await database.removeCollections(names);
  console.log(`Reset: removed ${deleted} records from ${names.length} collections.`);
  if (!process.argv.includes("--no-seed")) {
    await runSeed();
    console.log("Reset: demo data seeded.");
  }
}

main().catch((e) => { console.error(`Reset failed: ${e.cause || e.message}`); process.exit(1); });
