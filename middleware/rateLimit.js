const config = require("../config");
const { TooManyRequestsError } = require("../utils/errors");

// Fixed-window limiter. Keyed by signed-in user when there is one, otherwise by IP.
// An in-memory counter is enough for the single-instance deployment described in the README.
module.exports = function rateLimit(name, max = config.rateLimit.max, windowMs = config.rateLimit.windowMs) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.user ? `u:${req.user.id}` : `ip:${req.ip}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    if (entry.count > max) {
      throw new TooManyRequestsError(`Too many ${name} requests. Please wait a moment.`, "RATE_LIMITED", Math.ceil((entry.resetAt - now) / 1000));
    }
    next();
  };
};
