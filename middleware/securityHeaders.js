// Helmet-equivalent security headers written with Node only (no extra dependency).
// The API serves JSON, so the default policy blocks everything. /api-docs gets a relaxed CSP for Swagger UI.
const config = require("../config");

const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const DOCS_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://unpkg.com",
  "img-src 'self' data: https://unpkg.com",
  "connect-src 'self'",
  "frame-ancestors 'none'",
].join("; ");

module.exports = function securityHeaders(req, res, next) {
  res.setHeader("Content-Security-Policy", req.path.startsWith("/api-docs") ? DOCS_CSP : API_CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  if (config.requireHttps) res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  next();
};
