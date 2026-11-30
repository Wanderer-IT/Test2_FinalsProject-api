const config = require("../config");
const { AppError } = require("../utils/errors");

// Only the configured origins may call the API from a browser (S-09). Wildcards are removed in config.
// Requests without an Origin header (Postman, server-to-server webhooks) are not browser requests and pass through.
module.exports = function cors(req, res, next) {
  const origin = req.headers.origin;
  if (origin) {
    if (!config.corsOrigins.includes(origin)) throw new AppError(403, "CORS_ORIGIN_NOT_ALLOWED", "This origin is not allowed to use the API");
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,Idempotency-Key,X-Simulate-AI-Outage");
    res.setHeader("Access-Control-Expose-Headers", "X-Request-Id,Idempotent-Replayed,Retry-After");
    res.setHeader("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") return res.status(204).send();
  next();
};
