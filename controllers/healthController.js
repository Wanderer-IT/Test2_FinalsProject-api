const ApiResponseBuilder = require("../utils/ApiResponseBuilder");
const database = require("../db/supabase");
const { decorateController } = require("../utils/decorators");

module.exports = decorateController("health", {
  check: async (req, res) => {
    const db = await database.ping();
    const data = { status: db.reachable ? "ok" : "degraded", service: "brewgo-api", version: "v1", time: new Date().toISOString(), database: db };
    new ApiResponseBuilder().status(db.reachable ? 200 : 503).success(data).send(res);
  },
});
