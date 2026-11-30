# Business rules (L3-01, L3-04)

## Concept statement (L3-01) - needs instructor approval
**Brew Go** is a specialty coffee shop with several branches where customers order drinks, pastries, coffee beans and merchandise, mostly for **pickup**. Its custom rules exist because a coffee bar has a fixed number of baristas and a loyal repeat customer base:
1. **Pickup-slot capacity** - a branch can only prepare so many orders per 15-minute window, so the order flow must reserve a slot.
2. **Brew Rewards** - points, tiers, a daily streak and redeemable coupons reward repeat orders and change what the customer pays.
Roles: customer, administrator (store operator), barista (floor staff who move orders through preparation).
> Instructor approval: _______________ (name, date). Replace this line when the concept is approved (required before implementation per L3-01).

## Level 3 features
| # | Feature | Data model | Rule | API | UI path |
|---|---|---|---|---|---|
| 1 | Pickup-slot capacity | `branches.slotCapacity`, `orders.pickupSlot` | Slot = 15-min window of `pickupTime`. Active orders (`pending_payment`, `paid`, `preparing`) in the same branch+slot may not exceed capacity. Full slot -> checkout refused, no stock held. | `GET /branches/:id/pickup-slots`, `POST /checkout` (`pickupTime: "HH:MM"`), `PATCH /branches/:id` (admin) | Pick a time -> see remaining spots; admin sets capacity |
| 2 | Brew Rewards | `users.pointsBalance/lifetimePoints`, `ledger`, `streaks`, `rewards`, `userCoupons` | Points earned once when an order becomes paid (floor(total / 10)); tiers by lifetime points; redeem points for a coupon; 5-day streak bonus; reward coupons are single use and belong to one user | `GET /rewards`, `POST /rewards/redeem`, `POST /rewards/streak/check-in` | Rewards tab |
| - | Barista role | `users.role = "barista"` | May list orders and move them preparing -> ready -> completed only; cannot cancel, create products, coupons or stock changes | `PATCH /orders/:id/status` | Staff screen |

Tests: slot capacity -> `tests/services.test.js` "Level 3: pickup-slot capacity"; rewards -> `tests/smoke.js` (rewards, redeem, streak); barista 403 -> `tests/smoke.js` and Postman folders 8 and 10.

## Rule catalogue
| Rule | Enforced by | Error |
|---|---|---|
| Duplicate email/phone | `authService.register` + unique index | 409 `EMAIL_TAKEN`, `PHONE_TAKEN` |
| Wrong login | `authService.login` (generic message) | 401 `INVALID_CREDENTIALS` |
| Admin-only routes | `requireRole("admin")` | 401 `TOKEN_MISSING`, 403 `FORBIDDEN` |
| Client price/total ignored | checkout recomputes from DB | - |
| Not enough stock | `InventoryService.assertAvailable/take` | 409 `INSUFFICIENT_STOCK` |
| Last unit race | atomic conditional update | one 201, one 409 |
| Coupon invalid / inactive / expired / exhausted / per-customer / min spend | `couponService` | 422 `COUPON_INVALID`, `COUPON_INACTIVE`, `COUPON_EXPIRED`, `COUPON_EXHAUSTED`, `COUPON_ALREADY_USED` or `COUPON_CUSTOMER_LIMIT`, `COUPON_MIN_SPEND` |
| Duplicate coupon code | unique index | 409 `COUPON_CODE_TAKEN` |
| Used coupon deleted | `couponService.remove` | 409 `COUPON_IN_USE` |
| Same Idempotency-Key | `checkoutFacade` | same order returned; changed body -> 409 `IDEMPOTENCY_KEY_REUSED`; missing -> 400 |
| Cash only for pickup | `#validateRules` | 422 `PAYMENT_METHOD_NOT_ALLOWED` |
| Pickup time inside opening hours and >= 10 min ahead | `#validateRules` | 422 `VALIDATION_ERROR` |
| Full pickup slot | `slotService.assertAvailable` | 409 `SLOT_FULL` |
| Illegal status change | `OrderState.canMoveTo` | 409 `ILLEGAL_ORDER_STATE` |
| Cancel a paid order | state machine (no `paid -> cancelled`) | 409 `ILLEGAL_ORDER_STATE` |
| Mark paid by hand | `orderController.updateStatus` | 409 `MANUAL_STATUS_NOT_ALLOWED` |
| Barista beyond floor statuses | `orderController.updateStatus` | 403 `FORBIDDEN` |
| Other customer's order | `orderService.getRecordFor` | 404 `ORDER_NOT_FOUND` |
| Paying twice | `paymentService.retry` | 409 `ORDER_ALREADY_PAID` |
| Payment amount/currency differs | `paymentService.applyLocked` | order flagged, stays `pending_payment` |
| Negative stock | `InventoryService.adjust` | 422 `NEGATIVE_STOCK` |
| Inactive product | `productService` | hidden from customers, 404 on detail, cannot be carted |
| Delete product that was ordered | `productService.remove` | soft delete (204), history kept |
| Delete non-empty category | `productService.deleteCategory` | 409 `CATEGORY_NOT_EMPTY` |
| AI outage / bad output | `aiService` | 503 `AI_UNAVAILABLE` |
| Too many requests | `rateLimit` | 429 `RATE_LIMITED` (+ `Retry-After`) |
