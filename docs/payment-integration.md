# Payment integration (D-09)

## Configuration
| Variable | Meaning |
|---|---|
| `PAYMENT_PROVIDER` | `maya` (sandbox) or `mock` (offline development and tests only; the mock hosted page returns 404 when `NODE_ENV=production`) |
| `MAYA_BASE_URL` | `https://pg-sandbox.paymaya.com` (sandbox) |
| `MAYA_PUBLIC_KEY`, `MAYA_SECRET_KEY` | Your own sandbox keys from Maya Business Manager. **Not committed**; `.env.example` is blank |
| `WEBHOOK_SECRET` | Long random string. Required in production (no fallback) |

The secret key is used only inside `services/gateways/mayaGateway.js` (server side). Checkout responses expose only the hosted `checkoutUrl`.

## Flow
See `docs/architecture.md` section 3 (sequence diagram incl. the missed-webhook path).
1. `POST /checkout` creates the order (`pending_payment`), reserves stock and asks the provider for a hosted session. The order stores `payment.sessionId` (unique in the database).
2. The customer pays on the hosted page with sandbox credentials. The return page (`/payment/success`) is informational; it calls `POST /orders/:id/reconcile` to ask the gateway for the truth.
3. The gateway calls the webhook. Only a **verified** status moves the order.

## Webhook endpoints
| Endpoint | Authentication | Notes |
|---|---|---|
| `POST /webhooks/payments` | `X-Webhook-Signature: sha256=<hex>` = HMAC-SHA256 of the **raw body** with `WEBHOOK_SECRET`, compared in constant time | Body `{ id, type, data: { sessionId } }`. Missing/wrong signature -> `401 WEBHOOK_SIGNATURE_INVALID`, nothing changes. |
| `POST /webhooks/maya?token=<WEBHOOK_SECRET>` | secret token in the URL | Maya callbacks are not signed with a shared HMAC, so the token authenticates the caller and the body is still never trusted: the API re-reads the payment from Maya. Register with `npm run maya:webhooks` after deploying over HTTPS. |

Processing (`services/webhookService.js`):
1. Verify signature/token (401 on failure).
2. Store the event under a unique `eventId` (database unique index). `processed` events replayed -> `{ duplicate: true }`, no second payment, no second status change.
3. Unknown event types are stored as `ignored` and answered 200.
4. Known types: ask the gateway (status, amount, currency) and apply the transition. Not-yet-paid or forged events stay `unverified` and can be retried safely.
5. Gateway or database errors are recorded as `failed` and answered 200 so the gateway does not retry forever; reconciliation recovers the order.

## Verification and amount integrity (L2-06, L2-09, S-08)
Before `paid`, the API reads the gateway payment and compares **amount (in centavos) and currency** with the order. A mismatch: the order stays `pending_payment`, `payment.flag` stores expected vs reported values, an `auditLog` record is written, the console logs both values, and the order appears in `GET /admin/dashboard` -> `flaggedPayments` and in `GET /orders?flagged=true`.
If the gateway response contains **no** amount or currency, the order is treated as unverified: it is flagged (`PAYMENT_MISMATCH`) and **not** marked paid (fails closed). Request logs never include the query string, so the Maya webhook token is not written to logs.

## Failed, cancelled, expired (L2-07)
| Gateway status | Result |
|---|---|
| failed | Order stays `pending_payment`, `payment.status=failed`, stock still reserved, customer notified. `POST /orders/:id/retry-payment` creates a **new** session (reuses the open one if still active; refuses with 409 if already paid). |
| cancelled / expired (gateway) | Order `cancelled`, reservation released, coupon use returned. |
| abandoned | Sweeper (every 5 min) asks the gateway, then moves to `expired` and releases the reservation (default 30 min, `PENDING_EXPIRY_MINUTES`). |
A paid order is never reversed: `paid -> cancelled` is not an allowed transition, and staff cannot set `paid` by hand (409 `MANUAL_STATUS_NOT_ALLOWED`).

## Replay and missed-webhook demo (for the video)
1. Pay an order in the sandbox. 2. Re-send the same signed webhook twice: the second answer shows `duplicate: true`; the order has one status-history row for `paid`. 3. For a missed webhook, pay but block the webhook, then call `POST /orders/:id/reconcile` (or wait for the sweeper); the order becomes `paid`.
Evidence to attach by the group: screen recording, Maya dashboard screenshot (hide keys), the webhook event rows (`webhookEvents` in Supabase).

## Tested here
`tests/services.test.js` (signature, replay, unknown type, mismatch, retry, reconcile, expiry) and `tests/maya.test.js` (Maya adapter against a local fake that checks auth, amounts and reference length). **A real Maya sandbox payment was not run while this was written** - do one before the defense.
