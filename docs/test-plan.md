# Test plan and results (D-11, T-14, T-15, T-25)

Run date of the results below: **2026-11-30**, Node v22.23.5, Linux, after `npm install`. `npm test` runs all five suites with one command and passes.

## How to run
| Command | What it runs | Needs |
|---|---|---|
| `npm run test:offline` | `tests/services.test.js` + `tests/openapi.test.js` | Node only (no Express, no internet) |
| `npm test` | the two above + `tests/smoke.js`, `tests/maya.test.js`, `tests/database.test.js` (HTTP tests: the real Express app on a random port against a **fake Supabase REST server** and a **fake Maya server**) | `npm install` first |
| Postman | import `postman/brewgo-api.postman_collection.json` + `brewgo.postman_environment.json`, set `webhookSecret`, run the folders in order | API running |

All suites create their own throw-away fake database, so they clean up after themselves and can run repeatedly. They call the code over HTTP (`smoke`, `maya`, `database`) or call services against a database server (`services`), not only pure functions.

## Results actually obtained
| Suite | Result |
|---|---|
| `tests/services.test.js` | **146 passed, 0 failed** |
| `tests/openapi.test.js` | **16 passed, 0 failed** |
| `tests/smoke.js` (HTTP, real Express app) | **151 passed, 0 failed** |
| `tests/maya.test.js` (HTTP, fake Maya server) | **30 passed, 0 failed** |
| `tests/database.test.js` (HTTP, fake Supabase server) | **48 passed, 0 failed** |
| `npm audit --omit=dev` (S-13) | **found 0 vulnerabilities** (2026-11-30) |
| Route wiring | all 70 routes in `routes/index.js` were loaded against a stub router that rejects undefined handlers: 70 routes OK |
| Real Gemini/OpenAI/Maya calls | **Not run** (no keys, no network). Adapters were tested against local fake servers that check headers, JSON mode, token limits, timeouts and 429 |

Paste area for the group:
```
npm test output (2026-11-30): 146 + 16 + 151 + 30 + 48 passed, 0 failed
npm audit output (2026-11-30): found 0 vulnerabilities
```

## Test cases (expected = what the test asserts; all rows marked "services" passed on 2026-11-29)
| Area | Case | Expected | Suite | Result |
|---|---|---|---|---|
| Auth | duplicate email | 409 `EMAIL_TAKEN` | services | pass |
| Auth | wrong password / unknown user | 401 generic `INVALID_CREDENTIALS` | services | pass |
| Auth | password storage, token storage | salted hash; only token hash stored | services | pass |
| Auth | tampered / missing / expired token | 401 `TOKEN_INVALID` / `TOKEN_MISSING` / `TOKEN_EXPIRED` | services | pass |
| Roles | customer, barista, anonymous on admin route | 403 / 403 / 401 | services (middleware), smoke (HTTP) | pass (services) |
| Validation | `{ "$ne": null }` login, unknown fields, wrong types, query operators | 422, stripped, 422, 422 | services | pass |
| Pricing | client sends price/total/discount | ignored; server total 300 | services | pass |
| Idempotency | same key / changed body / missing key | same order / 409 / 400 | services | pass |
| Stock | two checkouts for last unit | one success, one 409 `INSUFFICIENT_STOCK`, stock 0 | services | pass |
| Reservation | created, committed on paid, released once on cancel/expiry | records order, product, qty, expiry | services | pass |
| Webhook | missing / altered / wrong-secret signature | 401 `WEBHOOK_SIGNATURE_INVALID` | services | pass |
| Webhook | replay, unknown type, unique event id | duplicate; ignored; DB rejects 2nd insert | services | pass |
| Webhook | forged "paid" for unpaid session | order unchanged (gateway asked) | services | pass |
| Payment | failed -> retry -> pay; open session reused; paid twice | new session; reuse; 409 | services | pass |
| Payment | missed webhook; reconcile; sweeper expiry | order paid / expired, stock back | services | pass |
| Payment | amount or currency mismatch | not paid, flagged, on dashboard | services | pass |
| Lifecycle | cancel paid, illegal transition, other user's order | 409, 409, 404 | services | pass |
| Observer | notification + audit listeners; new listener | run; no change to orderService | services | pass |
| Coupons | expired, unknown, min spend, per-customer, exhausted, inactive, duplicate, delete used | specific 422 / 409 codes | services | pass |
| Admin | stock audit fields, negative stock, edit via product API | recorded; 422; recorded | services | pass |
| Admin | inactive hidden, soft delete, category rules, filters, sort whitelist | as documented | services | pass |
| Dashboard | paid count, gross sales, pending reconcile with DB | equal | services | pass |
| Level 3 | slot capacity, SLOT_FULL leaves no order or stock hold | 409 `SLOT_FULL` | services | pass |
| AI | valid, unknown/duplicate ids, inactive product, bad JSON, wrong shape, fenced JSON | grounded / discarded / 503 / 503 / repaired | services | pass |
| AI | provider error text, timeout, 429, missing key, outage flag | never leaked; 503 `AI_UNAVAILABLE` | services | pass |
| AI | injection text, delimiters, no user data sent, input cut, token limit | sanitised; one delimiter; none sent; <= max | services | pass |
| AI | proxy cache and daily budget | 1 provider call; 503 after budget | services | pass |
| OOP | abstract classes, subclasses, factory, composition | as designed | services | pass |
| Contract | every route documented and vice versa, examples, error shape | match | openapi | pass |
| HTTP | headers, CORS 403, query injection, admin 401/403 matrix, dashboard, stock, coupons, filters, Swagger, signed webhook replay | see `tests/smoke.js` | smoke | not run here |

## Known limitations
One API instance only (in-memory locks and rate limiter); Maya sandbox flow unverified end to end; amount check skipped if the gateway sends no amount; Git history, code review and contribution evidence are the group's to supply.

## Fixes made while preparing the final run (2026-11-30)
- `tests/smoke.js` expectations were updated to the current seed prices (150 base price): cart line 215 x 2 = 430, delivery total 150 + 50 = 200; the points check now reads the order after payment; the balance check allows a time-of-day mission bonus.
- `app.js` now sets `query parser` to `extended`. Express 5 defaults to `simple`, which never turned `?category[$ne]=x` into an object, so `queryGuard` (S-05) did not run. It now returns 422.
- Webhook token: request logging no longer prints the query string, so `?token=<WEBHOOK_SECRET>` never reaches the logs (S-06).
- Payment amount check fails closed: a gateway answer without amount or currency is flagged and the order is not marked paid (L2-09, S-08).
