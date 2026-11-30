# Architecture (D-04, T-21, T-22)

## 1. System context (trusted vs untrusted)

```mermaid
flowchart LR
  subgraph untrusted["Untrusted: user devices"]
    B[Browser]
    R[React storefront and admin app]
  end
  subgraph trusted["Trusted: our backend"]
    A[Express API /api/v1]
    D[(Supabase Postgres)]
  end
  subgraph external["External services"]
    P[Payment gateway - Maya sandbox - hosted checkout page]
    I[AI provider - Gemini or OpenAI]
  end
  B --> R
  R -- "HTTPS JSON + bearer token" --> A
  A -- "service_role key, server only" --> D
  A -- "create session / read payment status (secret key)" --> P
  B -. "customer pays on hosted page" .-> P
  P -- "signed webhook (gateway -> API)" --> A
  A -- "prompt + candidate products only (API key, server only)" --> I
```

Rules that follow from the picture: the browser never sees the payment secret key, the AI key or the database key; every price, total, stock number and role check is decided in the API; the gateway and AI provider are treated as unreliable (timeouts, wrong data, outages).

## 2. Layers (MVC, T-01)

| Layer | Folder | Responsibility |
|---|---|---|
| Route | `routes/` | Maps URL + method to middleware and a controller. No queries, no rules. |
| Middleware | `middleware/` | Request id, security headers, HTTPS, CORS, query guard, auth, role check, rate limit, validation, error shape. |
| Controller | `controllers/` | Reads the validated request, calls one service method, formats the response. |
| Service | `services/` | Business rules: pricing, coupons, inventory, order state machine, payments, AI. |
| Model / repository | `repositories/`, `db/supabase.js` | The only code that talks to the database. |

Request trace for `POST /api/v1/checkout`:
`routes/index.js` -> `authenticate` (token hash lookup) -> `validateCheckout` (types, enums, strips unknown fields) -> `cartController.checkout` -> `checkoutFacade.checkout` -> `cartService`, `inventoryService.assertAvailable`, `couponService.resolve`, `pricingService.quote`, `slotService.assertAvailable`, `inventoryService.take`, `orderService.create`, `inventoryService.reserve`, `couponService.markUsed`, `paymentService.forMethod().start` -> repositories -> Supabase.

## 3. Checkout and payment sequence (incl. missed webhook)

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer browser
  participant API as Express API
  participant DB as Database
  participant GW as Payment gateway
  C->>API: POST /checkout (Idempotency-Key)
  API->>DB: recompute prices, take stock atomically, create order pending_payment, reserve stock (expires)
  API->>GW: create checkout session (secret key)
  GW-->>API: sessionId + hosted checkoutUrl
  API->>DB: store sessionId on order
  API-->>C: order + checkoutUrl
  C->>GW: redirect, pays with sandbox credentials
  GW-->>C: redirect to /payment/success (informational only)
  GW->>API: POST /webhooks/... (signed)
  API->>API: verify HMAC of RAW body (401 if invalid)
  API->>DB: store event id (unique); duplicate => stop
  API->>GW: GET payment status, amount, currency (never trust the webhook body)
  alt status paid and amount+currency match
    API->>DB: order -> paid, reservation committed, history row (actor gateway)
  else mismatch
    API->>DB: flag order (expected vs reported), stay pending_payment
  end
  Note over C,API: Missed webhook path
  C->>API: POST /orders/:id/reconcile (return page, admin, or sweeper every 5 min)
  API->>GW: GET payment status
  API->>DB: apply the same verified transition (idempotent)
```

Failed attempt: gateway reports `failed` -> order stays `pending_payment`, `payment.status=failed`, stock stays reserved -> `POST /orders/:id/retry-payment` creates a **new** session (the old session id is kept in `payment.previousSessions`). Abandoned: the sweeper asks the gateway first, then moves the order to `expired` and releases the reservation.

## 4. Order state machine

```mermaid
stateDiagram-v2
  [*] --> pending_payment: card / e-wallet checkout
  [*] --> preparing: cash on pickup
  pending_payment --> paid: verified payment event
  pending_payment --> cancelled: customer or staff
  pending_payment --> expired: sweeper after reservation expiry
  paid --> preparing
  preparing --> ready
  ready --> completed
```
A paid order is never reversed (refunds are out of scope). Illegal transitions return 409 `ILLEGAL_ORDER_STATE` with the allowed next states.

## 5. Class / module model (T-23)

```mermaid
classDiagram
  class PaymentProvider {
    <<abstract>>
    +name*
    +createSession(order, buyer)*
    +getSession(sessionId)*
  }
  PaymentProvider <|-- MayaProvider
  PaymentProvider <|-- MockProvider
  class AiProvider {
    <<abstract>>
    +name*
    +generate(prompt)*
  }
  AiProvider <|-- GeminiProvider
  AiProvider <|-- OpenAiProvider
  AiProvider <|-- MockAiProvider
  class CheckoutFacade
  CheckoutFacade o-- InventoryService
  CheckoutFacade o-- CouponService
  CheckoutFacade o-- PricingService
  CheckoutFacade o-- SlotService
  CheckoutFacade o-- OrderService
  CheckoutFacade o-- PaymentService
  PaymentService ..> PaymentProviderFactory
  PaymentProviderFactory ..> PaymentProvider
  class AiServiceProxy
  class AiProductAdvisor
  AiServiceProxy o-- AiProductAdvisor : same recommend()
  AiProductAdvisor ..> AiProviderFactory
  OrderService ..> OrderEvents : publishes
  OrderListeners ..> OrderEvents : subscribes
```
