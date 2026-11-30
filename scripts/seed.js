// npm run seed - adds the demo data (5 categories, 20 products, 3 branches, 3 coupons, 4 accounts).
// Safe to run repeatedly: records are matched by natural keys, so nothing is duplicated.
const { runSeed } = require("../db/bootstrap");

runSeed()
  .then((r) => { console.log(r.seeded ? "Seed complete: demo data added." : "Seed complete: catalog topped up, existing demo data kept (nothing duplicated)."); })
  .catch((e) => { console.error(`Seed failed: ${e.cause || e.message}`); process.exit(1); });
