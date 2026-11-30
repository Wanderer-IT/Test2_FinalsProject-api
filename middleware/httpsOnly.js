// S-14: in production the API only answers over HTTPS (the hosting proxy sets X-Forwarded-Proto).
const config = require("../config");
const { AppError } = require("../utils/errors");

module.exports = function httpsOnly(req, res, next) {
  if (!config.requireHttps) return next();
  if (req.secure || req.get("X-Forwarded-Proto") === "https") return next();
  throw new AppError(426, "HTTPS_REQUIRED", "This API is only available over HTTPS");
};
