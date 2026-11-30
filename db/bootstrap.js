const database = require("./supabase");

async function initDatabase({ seed = true } = {}) {
  database.assertConfigured();
  const { empty } = await database.verify();
  if (empty && seed) {
    const { seedDemoData } = require("../models/seedDemo");
    await seedDemoData();
    return { database: "supabase", seeded: true };
  }
  return { database: "supabase", seeded: false };
}

// `npm run seed`: safe to run any number of times. It only adds what is missing (matched by natural keys).
async function runSeed() {
  database.assertConfigured();
  await database.verify();
  const { seedDemoData } = require("../models/seedDemo");
  return seedDemoData();
}

module.exports = { initDatabase, runSeed };
