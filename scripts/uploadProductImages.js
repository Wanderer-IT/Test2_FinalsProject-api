const path = require("path");
require("../config");
const db = require("../db/supabase");
const imageService = require("../services/imageService");

async function main() {
  db.assertConfigured();
  const dir = path.resolve(process.argv[2] || path.join(__dirname, "product-images"));
  const { stored } = await imageService.importFolder(dir, { overwrite: true, log: console.log });
  console.log(`Done: ${stored} image(s) saved in the database.`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
