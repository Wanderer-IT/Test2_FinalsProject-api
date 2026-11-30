# Design patterns and OOP (D-07, B.5.3, B.5.4)

Every pattern below is used in the live request path. Open the listed file and follow the request.

## Pattern map

| Pattern | Category | Where | Used by |
|---|---|---|---|
| MVC | Architectural | `routes/`, `controllers/`, `services/`, `repositories/` | every request |
| Singleton | Creational | `db/supabase.js`, `repositories/index.js`, `services/orderEvents.js`, `services/inventoryService.js` | every request |
| Factory Method | Creational | `services/payments/PaymentProviderFactory.js`, `services/ai/AiProviderFactory.js` | checkout, AI endpoint |
| Facade | Structural | `services/checkoutFacade.js`, `services/paymentService.js`, `services/homeFacade.js` | checkout, payments |
| Proxy | Structural | `AiServiceProxy` in `services/aiService.js` | `POST /ai/recommendations` |
| Decorator | Structural | `utils/decorators.js` (`withLogging`), `middleware/*` | every controller |
| Observer | Behavioral | `services/orderEvents.js`, `services/orderListeners.js` | every order status change |
| Strategy | Behavioral | `services/pricingService.js` (fee and discount strategies) | checkout, cart |
| State | Behavioral | `services/orderService.js` (`OrderState` subclasses) | order lifecycle |
| Builder | Creational | `utils/ApiResponseBuilder.js` | every response |

### MVC
- **Problem:** HTTP code, business rules and SQL mixed together are hard to test and change.
- **Files:** see layers in `docs/architecture.md`. No route file contains a query or a rule.
- **Flow:** route -> middleware -> controller -> service -> repository -> database.
- **Trade-off:** more files and one extra hop per request, but services can be tested with no HTTP (`tests/services.test.js`).
- **Rejected:** fat route handlers (fast to write, impossible to test without HTTP).

### Singleton
- **Problem:** one database client and one instance of each repository, one event bus, one inventory service.
- **Files:** `db/supabase.js` exports functions over a single module-level config; `repositories/index.js` exports one instance per repository; `orderEvents.js` exports `new OrderEvents()`. Node caches modules, so every `require` returns the same instance.
- **Flow:** services `require("../repositories")` and share the instances.
- **Trade-off:** no wiring code; but hidden global state. Tests replace the database by pointing config at a fake server instead of mocking the singleton.
- **Rejected:** a hand-written `getInstance()` class - it adds ceremony Node's module cache already gives.

### Factory Method
- **Problem:** the checkout must not know whether it pays through Maya or the offline mock, and the AI advisor must not know Gemini from OpenAI.
- **Files:** `PaymentProviderFactory.create(name)` returns `MayaProvider` or `MockProvider` (both extend `PaymentProvider`). `AiProviderFactory.create(name)` returns `GeminiProvider`, `OpenAiProvider` or `MockAiProvider`.
- **Flow:** `paymentService.forMethod("ewallet").start()` -> `factory.create()` (from `PAYMENT_PROVIDER`) -> `provider.createSession()`.
- **Trade-off:** adding a provider is one class plus one line in the factory; the cost is one more indirection.
- **Rejected:** `if (provider === "maya")` branches inside the checkout.

### Facade
- **Problem:** checkout touches seven collaborators; a payment needs gateway calls, status mapping, amount checks and reconciliation.
- **Files:** `CheckoutFacade.checkout()` is the only call the controller makes. `paymentService` hides provider calls, status mapping, mismatch flags, retry, sweeper.
- **Flow:** `cartController.checkout` -> `checkoutFacade.checkout` -> collaborators.
- **Trade-off:** controllers stay tiny; the facade is a large class and must be kept from absorbing rules that belong to the collaborators.
- **Rejected:** controller orchestrating the services itself (duplicated in every client of checkout).

### Proxy
- **Problem:** AI calls cost money and time; identical questions should not pay twice and the budget must be bounded.
- **Files:** `AiServiceProxy` has the **same** `recommend(query, user, options)` method as `AiProductAdvisor` and wraps it: 60 s cache, per-call logging (hash only, never the text), daily call budget. `exports.recommend` in `aiService.js` calls the proxy, so it is in the real path.
- **Flow:** `extras.aiRecommend` -> `aiService.recommend` -> proxy -> advisor -> provider.
- **Trade-off:** cheaper and bounded; cache can serve a 60 s old answer. Only successful answers are cached.
- **Rejected:** caching inside the advisor (mixes retrieval/validation with cost control).

### Decorator
- **Problem:** log every request without editing each handler; add auth/validation around handlers.
- **Files:** `decorateController` wraps every controller function with `withLogging`; middleware (`authenticate`, `requireRole`, validators, `rateLimit`) wraps routes the same way.
- **Flow:** `module.exports = decorateController("orders", {...})`.
- **Trade-off:** behavior added in one place; stack traces get one extra frame.
- **Rejected:** logging statements copied into each controller.

### Observer
- **Problem:** when an order changes status we need a notification and an audit record, and later maybe email, without growing `orderService`.
- **Files:** `orderEvents.js` (`subscribe`, `publish`), `orderListeners.js` (notification listener, audit listener), `orderService.move()` publishes `order.status_changed`.
- **Flow:** `orderService.transition` -> `events.publish` -> listeners run; a failing listener is logged and never breaks the order.
- **Trade-off:** `orderService` knows nothing about notifications; ordering of listeners and error handling are now the bus's job. `tests/services.test.js` subscribes a new listener and proves no change to `orderService` is needed.
- **Rejected:** calling `notificationService.push` directly inside `move()` (what the code did before - see refactor note).

### Strategy
- **Problem:** delivery fee and coupon discount calculations vary by input.
- **Files:** `FeeStrategy` -> `PickupFee`, `DeliveryFee`; `DiscountStrategy` -> `NoDiscount`, `FixedDiscount`, `PercentDiscount`, selected at runtime from `fulfillment` and `coupon.type`.
- **Trade-off:** a new discount type is one class; for two or three variants it is more code than a `switch`.

### State
- **Problem:** order statuses must follow a documented machine, not arbitrary strings.
- **Files:** `OrderState` subclasses (`PendingPaymentState`, ..., `ExpiredState`) each list their allowed next states; `move()` asks `canMoveTo`.
- **Trade-off:** illegal transitions are impossible by construction (409 `ILLEGAL_ORDER_STATE`).

## OOP

### Abstract base classes (T-16, T-17)
`PaymentProvider` (`services/payments/PaymentProvider.js`): three abstract members (`name`, `createSession`, `getSession`), the constructor throws `TypeError` when `new PaymentProvider()` is called, unimplemented members throw a clear error. Subclasses: `MayaProvider`, `MockProvider`. `AiProvider` (`services/ai/AiProvider.js`): abstract `name`, `generate`; subclasses `GeminiProvider`, `OpenAiProvider`, `MockAiProvider`. Both hierarchies are used **polymorphically**: `paymentService` and `AiProductAdvisor` call only base-class methods, and `tests/services.test.js` runs checkout and the advisor against more than one subclass.

**Why inheritance here:** the subclasses really are "a kind of" provider with the same contract and shared behavior (`AiProvider.postJson` is reused by Gemini and OpenAI). The hierarchy is one level deep.
**Risks of deep inheritance:** a change in a base class ripples to every subclass, and subclasses become coupled to base internals. That is why we stop at one level and use composition elsewhere.

### Composition (T-18)
`CheckoutFacade` is **composed of** injected collaborators (cart, coupons, pricing, inventory, slots, orders, payments, notifications) instead of inheriting from any of them. `AiServiceProxy` composes an advisor; `AiProductAdvisor` composes a provider factory. Test: `new CheckoutFacade({...})` accepts fakes.

### Encapsulation (T-19)
`CheckoutFacade` keeps its collaborators and `#validateRules` private (`#` fields); `AiServiceProxy` hides its cache, day and call counter in private fields; `InventoryService` is the only code that changes stock (through `adjust`, `take`, `release`) and enforces "never negative" in one place; routes never touch repositories.

## Refactor note (T-27)
**Before:** `checkoutFacade.js` was a module of functions that called `orderService`, `couponService`, etc. directly; `orderService` pushed notifications inline; `paymentService` held a mock gateway class, an adapter, three provider subclasses that all called the same adapter, and a hard-coded `if (provider === "maya")`.
**After:** (1) provider hierarchy with a real abstract contract and a factory; (2) checkout as a class with injected collaborators; (3) stock logic moved out of the facade and order service into `InventoryService`; (4) notifications moved behind the Observer. **Result:** the checkout and payment code lost its duplicated provider logic, `orderService` lost its dependency on notifications, and the suite (`npm run test:offline`: 144 service checks + 16 contract checks) passes after the change. Group note: record who did this refactor and the PR link in `docs/contributions.md`.
