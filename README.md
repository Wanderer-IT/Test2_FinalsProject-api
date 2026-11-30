# Brew Go API

REST API for the **Brew Go** coffee-ordering application (ITPE101 Final Project: AI-enhanced e-commerce with a REST API and payment gateway).
Node.js + Express, Supabase (Postgres), Maya sandbox payments, Gemini/OpenAI for the AI assistant. Base path: `/api/v1`.

## Deployed application
- **Frontend (React, Netlify):** https://projectfinals-dublin.netlify.app
- **API base URL:** https://new-folder-t1n5.onrender.com/api/v1 - Swagger UI: https://new-folder-t1n5.onrender.com/api-docs (free Render instances sleep when idle: open the health URL first to wake it)

## Prerequisites
Node.js 18+ (22 tested), a Supabase project, and (for the live demo) a Maya sandbox account and a Gemini or OpenAI API key.

## Install and run
```bash
npm install
cp .env.example .env        # fill in the values (see below). .env is git-ignored.
# 1) Supabase: SQL Editor -> paste supabase/schema.sql -> Run (safe to re-run)
npm start                   # http://localhost:3000   (npm run dev = auto-restart)
```
On the first start of an empty database the demo data is seeded automatically.

## Environment variables
See `.env.example` (all keys listed, no values). Required: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WEBHOOK_SECRET` (required in production), `CORS_ORIGINS`/`FRONTEND_URL`. Payments: `PAYMENT_PROVIDER=maya` with `MAYA_PUBLIC_KEY`, `MAYA_SECRET_KEY` (your own sandbox keys). AI: `AI_PROVIDER` + `GEMINI_API_KEY` or `OPENAI_API_KEY`. Never commit real values; rotate any key that was ever committed.

## Database, seed and reset
| Command | Purpose |
|---|---|
| `npm run seed` | Add demo data: 5 categories, 20 products, 3 branches, 3 coupons, 4 accounts. Safe to repeat (no duplicates). |
| `npm run reset -- --yes` | Wipe and re-seed the **development** database. Refuses in production or without `--yes`. |

Design details: `docs/database.md`.

## Tests
```bash
npm run test:offline   # services + OpenAPI contract: needs only Node
npm test               # everything (HTTP suites use fake Supabase and fake Maya; no internet needed)
npm run audit          # npm audit for production dependencies
```
Results and test cases: `docs/test-plan.md`.

## API documentation
- **Swagger UI:** `http://localhost:3000/api-docs` (deployed: https://new-folder-t1n5.onrender.com/api-docs)
- Contract: `openapi.yaml` / `openapi.json` (regenerate with `npm run openapi:build`; `tests/openapi.test.js` fails if routes and contract drift apart)
- Postman: import `postman/brewgo-api.postman_collection.json` and `postman/brewgo.postman_environment.json` (85 requests with assertions and negative cases). Set `webhookSecret` to the server's `WEBHOOK_SECRET` (never commit it).

### Versioning
All routes live under `/api/v1`. A breaking change (renamed field, removed endpoint, changed meaning) is released as `/api/v2` mounted next to `/api/v1`; v1 keeps working until clients migrate and is then removed with a deprecation notice. Additive changes (new optional fields or endpoints) stay in v1.

### Response format
Success `{ "success": true, "data": ..., "meta": ... }`; error `{ "success": false, "error": { "code", "message", "details" }, "requestId" }`. Codes: 200/201/204, 400, 401, 403, 404, 409, 422, 429, 503 (500 only for unexpected faults, with a generic message).

## Demo accounts (test-only)
| Role | Email | Password |
|---|---|---|
| Customer | `maya.santos@email.com` | `Password123` |
| Customer | `juan.delacruz@email.com` | `Password123` |
| Admin | `admin@brewgo.ph` | `Admin123!` |
| Barista | `barista@brewgo.ph` | `Barista123!` |
Change or remove these in any real deployment.

## What is where
| Topic | File |
|---|---|
| Architecture, sequence diagrams, class model | `docs/architecture.md` |
| Database, ERD, constraints | `docs/database.md` |
| Patterns, abstract classes, composition, refactor | `docs/design-patterns-oop.md` |
| Payments, webhooks, reconciliation | `docs/payment-integration.md` |
| AI integration | `docs/ai-integration.md` |
| Business rules and Level 3 concept | `docs/business-rules.md` |
| Security checklist | `docs/security.md` |
| Test plan and results | `docs/test-plan.md` |
| Code review / contributions (group to complete) | `docs/code-review.md`, `docs/contributions.md` |

## Payments with Maya (sandbox)
Set `PAYMENT_PROVIDER=maya` and your own keys. `POST /checkout` creates the order and a hosted Maya session; the customer pays on Maya's page; the return page calls `POST /orders/:id/reconcile`; Maya's callback hits `POST /api/v1/webhooks/maya?token=<WEBHOOK_SECRET>` after you register it with `PUBLIC_API_URL=https://your-api npm run maya:webhooks`. Maya sandbox test data: developers.maya.ph -> Sandbox credentials and cards. Full detail and limits: `docs/payment-integration.md`. `PAYMENT_PROVIDER=mock` gives an offline stand-in page for development (disabled in production).

## Deployment notes
- Deploy the API to an HTTPS host (for example Render); set `NODE_ENV=production`, all env vars, `CORS_ORIGINS` = your deployed React URL, `PUBLIC_API_URL`, `FRONTEND_URL`.
- Run **one** instance (locks and rate limiting are in memory).
- Production behavior: HTTPS enforced + HSTS, mock payment page off, simulated AI outage ignored, no fallback webhook secret.
- Health: `GET /api/v1/health` (503 when the database is unreachable).

## Level 3 features (business concept)
Pickup-slot capacity (`GET /branches/:id/pickup-slots`, `SLOT_FULL`) and Brew Rewards (points, tiers, streak, coupons); barista role for floor staff. See `docs/business-rules.md`.
