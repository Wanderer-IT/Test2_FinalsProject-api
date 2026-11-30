# Security checklist (B.6)

| ID | Requirement | Status / where |
|---|---|---|
| S-01 | Passwords hashed | scrypt with a per-user salt (`utils/password.js`), constant-time compare |
| S-02 | Short-lived tokens, secret in env | Random 256-bit bearer tokens, 12 h TTL (`TOKEN_TTL_HOURS`); only a SHA-256 hash is stored in the database. There is no signing secret to leak |
| S-03 | Role middleware on every protected route | `authenticate` + `requireRole(...)` in `routes/index.js`; tested with customer, barista and no token |
| S-04 | Validation on every write | `middleware/validate.js` + `validators.js`; unknown fields stripped; 422 |
| S-05 | Injection | Values are URL-encoded into PostgREST filters; query values must be plain strings (`queryGuard`); object-valued login fields -> 422 |
| S-06 | Secrets in env | No keys in code. `.env` ignored by git, `.env.example` has empty values. **Rotate** any Supabase key and the Maya sandbox keys that were in the previous version of this repository |
| S-07 | Webhook signature on raw body | `webhookService.verifySignature` (HMAC-SHA256) |
| S-08 | Verify payment with the gateway | `paymentService.applyLocked` |
| S-09 | CORS | Only `CORS_ORIGINS`; `*` ignored; unlisted browser origins get 403 |
| S-10 | Headers and rate limits | `middleware/securityHeaders.js` (CSP, nosniff, frame deny, referrer, HSTS in production, COOP/CORP, permissions policy); rate limits on auth, public, contact and AI routes |
| S-11 | No stack traces | `errorHandler` returns a generic 500 with `requestId`; details only in server logs |
| S-12 | AI key backend-only, output untrusted | `config.ai`; model text sanitised; client must render as text |
| S-13 | Dependency audit | Run `npm run audit` and paste the output into `docs/test-plan.md`. **Not run while authoring** (no network). Runtime dependencies are only `express` and `cors` (+ the unused `path` package, which can be removed with `npm uninstall path`) |
| S-14 | HTTPS | In production `httpsOnly` rejects non-HTTPS (`X-Forwarded-Proto`) and HSTS is sent. Confirm both deployed URLs use `https://` |

Not implemented / limitations: the in-memory rate limiter and the per-order locks assume **one** API instance; sessions are bearer tokens in the `Authorization` header (no cookies, so no CSRF surface); Swagger UI loads its script from a pinned unpkg version.
