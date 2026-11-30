// npm run openapi:build - regenerates openapi.json (and openapi.yaml when python3 + PyYAML exist) from one source.
// tests/openapi.test.js fails if routes/index.js and this contract ever disagree.
const fs = require("fs");
const path = require("path");

const S = (type, extra = {}) => ({ type, ...extra });
const str = (example, extra = {}) => ({ type: "string", example, ...extra });
const int = (example, extra = {}) => ({ type: "integer", example, ...extra });
const num = (example, extra = {}) => ({ type: "number", example, ...extra });
const bool = (example) => ({ type: "boolean", example });
const obj = (properties, required = []) => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const arr = (items) => ({ type: "array", items });

const schemas = {
  Meta: obj({ page: int(1), limit: int(20), total: int(20), totalPages: int(1), hasNext: bool(false) }),
  ErrorEnvelope: obj({
    success: bool(false),
    error: obj({ code: str("VALIDATION_ERROR"), message: str("Please fix the highlighted fields"), details: { description: "Field errors or extra context", example: [{ field: "price", message: "price must be at least 1" }] } }, ["code", "message"]),
    requestId: str("5b1c9d1e-3b5f-4a52-9a1b-2f3a9c1d7e11"),
  }, ["success", "error", "requestId"]),
  Product: obj({
    id: int(1), name: str("Spanish Latte"), description: str("Espresso with steamed milk and condensed milk."), category: str("hot"), price: num(150), currency: str("PHP"),
    imageUrl: str("/api/v1/products/1/image"), isBestSeller: bool(true), plantBased: bool(false), tags: arr(str("sweet")), isAvailable: bool(true), lowStock: bool(false),
    optionGroups: arr(S("object")), isFavorite: bool(false), stock: int(100, { description: "Staff only" }), isActive: bool(true, { description: "Staff only" }),
  }),
  ProductInput: obj({
    name: str("Mocha Latte", { minLength: 2, maxLength: 80 }), description: str("Espresso, milk and chocolate", { maxLength: 300 }), category: str("hot", { description: "Key of an existing category" }),
    price: num(160, { minimum: 1, maximum: 5000 }), imageUrl: str("", { maxLength: 300 }), stock: int(90, { minimum: 0, maximum: 10000 }),
    stockReason: str("Initial stock", { description: "Written to the stock audit trail when stock changes" }),
    isBestSeller: bool(false), available: bool(true), plantBased: bool(false), tags: arr(str("sweet")),
  }, ["name", "category", "price", "stock"]),
  Category: obj({ key: str("beans"), label: str("Coffee Beans"), productCount: int(3) }),
  Branch: obj({ id: int(1), name: str("BGC High Street"), address: str("9th Ave cor. 28th St"), city: str("Taguig City"), openTime: str("07:00"), closeTime: str("21:00"), phone: str("02 8123 4567"), acceptsDelivery: bool(true), slotCapacity: int(5) }),
  PickupSlots: obj({
    branchId: int(1), date: str("2026-11-29"), slotMinutes: int(15), capacity: int(5),
    slots: arr(obj({ slot: str("14:30"), capacity: int(5), booked: int(2), remaining: int(3), available: bool(true) })),
  }),
  User: obj({ id: int(1), fullName: str("Maya Santos"), email: str("maya.santos@email.com"), phone: str("09178902341"), address: str("Jose Ong St., Iligan City"), role: { type: "string", enum: ["customer", "admin", "barista"] }, tier: str("Gold"), pointsBalance: int(120) }),
  AuthSession: obj({ token: str("3f6c...64 hex characters"), tokenType: str("Bearer"), expiresAt: str("2026-11-30T04:00:00.000Z"), user: ref("User") }),
  CartLine: obj({ itemId: int(1), productId: int(13), name: str("Butter Croissant"), quantity: int(2), unitPrice: num(150), lineTotal: num(300), issues: arr(S("object")) }),
  Cart: obj({ items: arr(ref("CartLine")), pricing: ref("Pricing"), couponCode: { type: "string", nullable: true, example: "BREWGO10" } }),
  Pricing: obj({ subtotal: num(300), discount: num(30), deliveryFee: num(0), total: num(270), currency: str("PHP") }),
  StatusHistoryEntry: obj({ status: str("paid"), at: str("2026-11-29T08:00:00.000Z"), actor: obj({ type: { type: "string", enum: ["customer", "admin", "barista", "gateway", "system"] }, id: { type: "integer", nullable: true, example: 1 } }) }),
  Order: obj({
    id: int(8), orderNumber: str("BG-8930"), status: { type: "string", enum: ["pending_payment", "paid", "preparing", "ready", "completed", "cancelled", "expired"], example: "pending_payment" },
    fulfillment: { type: "string", enum: ["pickup", "delivery"] }, branchId: int(1), pickupTime: str("14:30"), pickupSlot: str("14:30"),
    items: arr(S("object")), pricing: ref("Pricing"),
    payment: obj({ method: str("ewallet"), status: str("pending"), provider: str("maya"), sessionId: str("chk_123"), checkoutUrl: str("https://pg-sandbox.paymaya.com/checkout?id=chk_123"), flag: { type: "object", description: "Present when the gateway reported a different amount or currency" } }),
    statusHistory: arr(ref("StatusHistoryEntry")), canCancel: bool(true), createdAt: str("2026-11-29T08:00:00.000Z"), updatedAt: str("2026-11-29T08:00:00.000Z"),
  }),
  CheckoutInput: obj({
    fulfillment: { type: "string", enum: ["pickup", "delivery"], example: "pickup" }, paymentMethod: { type: "string", enum: ["ewallet", "card", "cash"], example: "ewallet" },
    branchId: int(1), pickupTime: str("14:30", { description: 'Use "ASAP" or a 24-hour HH:MM time. HH:MM reserves a pickup slot.' }), deliveryAddress: str("Quezon Ave, Iligan City"), couponCode: str("BREWGO10"), note: str("Less ice"),
  }, ["fulfillment", "paymentMethod"]),
  Coupon: obj({
    id: int(1), code: str("BREWGO10"), title: str("10% off your order"), type: { type: "string", enum: ["percent", "fixed"] }, value: num(10), minSpend: num(100), expiresAt: str("2027-11-29T00:00:00.000Z"),
    usageLimit: { type: "integer", nullable: true, example: 500 }, perCustomerLimit: int(1), active: bool(true), usageCount: int(3), remaining: { type: "integer", nullable: true, example: 497 }, expired: bool(false),
  }),
  CouponInput: obj({
    code: str("WELCOME50", { pattern: "^[A-Za-z0-9_-]+$" }), title: str("PHP 50 off"), type: { type: "string", enum: ["percent", "fixed"] }, value: num(50), minSpend: num(200),
    expiresAt: str("2027-12-31T23:59:59Z"), usageLimit: int(100), perCustomerLimit: int(1), active: bool(true),
  }, ["code", "title", "type", "value", "expiresAt"]),
  StockAdjustmentInput: obj({ delta: int(-5, { description: "Relative change. Send delta OR setTo." }), setTo: int(20, { description: "Absolute count. Send delta OR setTo." }), reason: str("damaged in storage", { minLength: 3, maxLength: 200 }) }, ["reason"]),
  StockAdjustment: obj({ id: int(1), productId: int(14), productName: str("House Blend Beans 250g"), previousStock: int(25), newStock: int(20), delta: int(-5), reason: str("damaged in storage"), actor: obj({ type: str("admin"), id: int(3) }), at: str("2026-11-29T08:00:00.000Z") }),
  Dashboard: obj({
    generatedAt: str("2026-11-29T08:00:00.000Z"), currency: str("PHP"), totalOrders: int(12), paidOrders: int(9), grossSales: num(3450), pendingOrders: int(2), ordersByStatus: S("object"),
    lowStockThreshold: int(5), lowStock: arr(obj({ id: int(12), name: str("Almond Croissant"), category: str("pastries"), stock: int(3) })), flaggedPayments: arr(S("object")),
  }),
  AiRequest: obj({ query: str("something sweet and cold", { minLength: 3, maxLength: 200 }) }, ["query"]),
  AiResult: obj({
    label: str("AI-Assisted"), disclaimer: str("Suggestions are AI-assisted. Names, prices and availability come from our menu."), summary: str("Here are 2 picks for you."),
    products: arr(ref("Product")), reasons: arr(obj({ productId: int(6), reason: str("Sweet and creamy over ice") })),
  }),
  WebhookEvent: obj({ id: str("evt_1001"), type: str("checkout_session.payment.paid"), data: obj({ sessionId: str("cs_1000_abc123") }, ["sessionId"]) }, ["id", "type", "data"]),
  WebhookResult: obj({ received: bool(true), duplicate: bool(false), applied: bool(true), status: { type: "string", enum: ["processed", "ignored", "unverified", "unmatched", "failed"] } }),
  Notification: obj({ id: int(1), type: str("order"), title: str("Payment received"), body: str("BG-8930: We got your payment."), read: bool(false), createdAt: str("2026-11-29T08:00:00.000Z") }),
};

const idParam = (name = "id", description = "Numeric id") => ({ name, in: "path", required: true, description, schema: S("integer", { minimum: 1 }) });
const pageParams = [
  { name: "page", in: "query", schema: int(1, { minimum: 1 }) },
  { name: "limit", in: "query", schema: int(20, { minimum: 1, maximum: 50 }), description: "Maximum 50" },
];

// auth: public | user | staff (admin only) | floor (admin or barista)
const ops = [];
const op = (method, p, tag, summary, o = {}) => ops.push({ method, path: p, tag, summary, ...o });
const list = (schemaName) => ({ type: "array", items: ref(schemaName) });

op("get", "/health", "System", "Service and database health", { auth: "public", data: obj({ status: str("ok"), service: str("brewgo-api"), version: str("v1"), time: str("2026-11-29T08:00:00.000Z"), database: S("object") }), codes: [503] });

op("post", "/auth/register", "Auth", "Create a customer account and sign in", { auth: "public", body: obj({ fullName: str("Keth Bahian"), email: str("keth@example.com"), phone: str("917 123 4567"), address: str("Quezon Ave, Iligan City"), password: str("Brewgo2026", { minLength: 8, maxLength: 72 }), acceptTerms: bool(true) }, ["fullName", "email", "phone", "address", "password", "acceptTerms"]), data: ref("AuthSession"), ok: 201, codes: [409, 422, 429] });
op("post", "/auth/login", "Auth", "Sign in with email or phone", { auth: "public", body: obj({ identifier: str("maya.santos@email.com"), password: str("Password123") }, ["identifier", "password"]), data: ref("AuthSession"), codes: [401, 422, 429] });
op("post", "/auth/logout", "Auth", "End the current session", { auth: "user", data: obj({ loggedOut: bool(true) }) });

op("get", "/users/me", "Users", "Current profile, perks and tier", { auth: "user", data: ref("User") });
op("patch", "/users/me", "Users", "Update profile", { auth: "user", body: obj({ fullName: str("Maya S."), phone: str("09178902341"), address: str("New address 123"), avatarUrl: str("https://example.com/a.png") }), data: ref("User"), codes: [422] });
op("get", "/users/me/payment-methods", "Users", "List saved payment methods", { auth: "user", data: arr(S("object")) });
op("post", "/users/me/payment-methods", "Users", "Save a payment method (label only, never card numbers)", { auth: "user", body: obj({ type: { type: "string", enum: ["ewallet", "card"] }, provider: str("Visa"), last4: str("4108"), label: str("Visa ending in 4108") }, ["type", "provider"]), data: S("object"), ok: 201, codes: [422] });
op("delete", "/users/me/payment-methods/{id}", "Users", "Remove a saved payment method", { auth: "user", params: [idParam()], ok: 204 });

op("get", "/home", "Catalog", "Home screen bundle (categories, best sellers, active order)", { auth: "optional", data: S("object") });
op("get", "/branches", "Branches", "List branches", { auth: "public", data: list("Branch") });
op("get", "/branches/{id}", "Branches", "Get one branch", { auth: "public", params: [idParam()], data: ref("Branch") });
op("get", "/branches/{id}/pickup-slots", "Branches", "Pickup slots for today with remaining capacity (Level 3)", { auth: "public", params: [idParam()], data: ref("PickupSlots") });
op("patch", "/branches/{id}", "Branches", "Set the pickup-slot capacity of a branch (admin)", { auth: "staff", params: [idParam()], body: obj({ slotCapacity: int(5, { minimum: 1, maximum: 50 }) }, ["slotCapacity"]), data: ref("Branch"), codes: [422] });

op("get", "/categories", "Catalog", "List categories with product counts", { auth: "public", data: list("Category") });
op("post", "/categories", "Catalog", "Create a category (admin)", { auth: "staff", body: obj({ key: str("beans"), label: str("Coffee Beans") }, ["key", "label"]), data: ref("Category"), ok: 201, codes: [409, 422] });
op("patch", "/categories/{key}", "Catalog", "Rename a category (admin)", { auth: "staff", params: [{ name: "key", in: "path", required: true, schema: S("string") }], body: obj({ label: str("Beans") }, ["label"]), data: ref("Category"), codes: [422] });
op("delete", "/categories/{key}", "Catalog", "Delete an empty category (admin)", { auth: "staff", params: [{ name: "key", in: "path", required: true, schema: S("string") }], ok: 204, codes: [409] });

op("get", "/products", "Catalog", "Search, filter, sort and paginate products", {
  auth: "optional", paged: true, data: list("Product"),
  query: [
    { name: "search", in: "query", schema: S("string"), description: "Matches name, description and tags" },
    { name: "category", in: "query", schema: S("string") },
    { name: "minPrice", in: "query", schema: S("number", { minimum: 0 }) },
    { name: "maxPrice", in: "query", schema: S("number", { minimum: 0 }) },
    { name: "sort", in: "query", schema: S("string", { enum: ["name", "price_asc", "price_desc", "newest"] }) },
    { name: "available", in: "query", schema: S("string", { enum: ["true"] }), description: "Only in-stock products" },
    { name: "bestSeller", in: "query", schema: S("string", { enum: ["true", "false"] }) },
  ], codes: [422],
});
op("get", "/products/{id}", "Catalog", "Get one product", { auth: "optional", params: [idParam()], data: ref("Product") });
op("get", "/products/{id}/image", "Catalog", "Product image (binary)", { auth: "public", params: [idParam()], raw: "image/jpeg" });
op("put", "/products/{id}/image", "Catalog", "Replace a product image (admin, base64, max 1 MB)", { auth: "staff", params: [idParam()], body: obj({ contentType: str("image/jpeg"), data: str("<base64>") }, ["contentType", "data"]), data: S("object"), codes: [422] });
op("post", "/products", "Catalog", "Create a product (admin)", { auth: "staff", body: ref("ProductInput"), data: ref("Product"), ok: 201, codes: [422] });
op("put", "/products/{id}", "Catalog", "Replace a product (admin)", { auth: "staff", params: [idParam()], body: ref("ProductInput"), data: ref("Product"), codes: [422] });
op("patch", "/products/{id}", "Catalog", "Change some product fields (admin)", { auth: "staff", params: [idParam()], body: obj({ price: num(145), available: bool(false), stock: int(10), stockReason: str("recount") }), data: ref("Product"), codes: [422] });
op("delete", "/products/{id}", "Catalog", "Delete a product (admin). Soft-deleted when it appears in an order.", { auth: "staff", params: [idParam()], ok: 204 });
op("get", "/products/{id}/stock-adjustments", "Inventory", "Stock audit trail for a product (admin)", { auth: "staff", params: [idParam()], data: list("StockAdjustment") });
op("post", "/products/{id}/stock-adjustments", "Inventory", "Adjust stock with a reason (admin)", { auth: "staff", params: [idParam()], body: ref("StockAdjustmentInput"), data: ref("StockAdjustment"), ok: 201, codes: [422] });

op("get", "/coupons", "Coupons", "List coupons with usage counts (admin)", { auth: "staff", data: list("Coupon") });
op("post", "/coupons", "Coupons", "Create a coupon (admin)", { auth: "staff", body: ref("CouponInput"), data: ref("Coupon"), ok: 201, codes: [409, 422] });
op("get", "/coupons/{id}", "Coupons", "Get a coupon (admin)", { auth: "staff", params: [idParam()], data: ref("Coupon") });
op("patch", "/coupons/{id}", "Coupons", "Update or deactivate a coupon (admin)", { auth: "staff", params: [idParam()], body: obj({ active: bool(false), usageLimit: int(50) }), data: ref("Coupon"), codes: [422] });
op("delete", "/coupons/{id}", "Coupons", "Delete an unused coupon (admin)", { auth: "staff", params: [idParam()], ok: 204, codes: [409] });
op("get", "/admin/dashboard", "Admin", "Operational summary (admin)", { auth: "staff", data: ref("Dashboard") });

op("get", "/favorites", "Favorites", "List favorites", { auth: "user", data: list("Product") });
op("post", "/favorites", "Favorites", "Add a favorite", { auth: "user", body: obj({ productId: int(3) }, ["productId"]), data: ref("Product"), ok: 201, codes: [404, 422] });
op("delete", "/favorites/{productId}", "Favorites", "Remove a favorite", { auth: "user", params: [idParam("productId")], ok: 204 });

op("get", "/cart", "Cart", "View the cart with server-calculated totals", { auth: "user", data: ref("Cart"), query: [{ name: "fulfillment", in: "query", schema: S("string", { enum: ["pickup", "delivery"] }) }] });
op("delete", "/cart", "Cart", "Empty the cart", { auth: "user", ok: 204 });
op("post", "/cart/items", "Cart", "Add an item", { auth: "user", body: obj({ productId: int(13), quantity: int(2, { minimum: 1, maximum: 20 }), options: S("object"), note: str("Warm it please") }, ["productId"]), data: ref("Cart"), ok: 201, codes: [404, 409, 422] });
op("patch", "/cart/items/{itemId}", "Cart", "Change quantity, options or note", { auth: "user", params: [idParam("itemId")], body: obj({ quantity: int(3) }), data: ref("Cart"), codes: [404, 409, 422] });
op("delete", "/cart/items/{itemId}", "Cart", "Remove an item", { auth: "user", params: [idParam("itemId")], data: ref("Cart"), codes: [404] });
op("post", "/cart/coupon", "Cart", "Apply a coupon code", { auth: "user", body: obj({ code: str("BREWGO10") }, ["code"]), data: ref("Cart"), codes: [422] });
op("delete", "/cart/coupon", "Cart", "Remove the coupon", { auth: "user", data: ref("Cart") });
op("post", "/checkout", "Checkout", "Create an order and a payment session (requires Idempotency-Key)", {
  auth: "user", body: ref("CheckoutInput"), ok: 201, codes: [400, 409, 422, 503],
  headers: [{ name: "Idempotency-Key", in: "header", required: true, schema: S("string", { minLength: 8, maxLength: 128 }), description: "Repeating the same key and body returns the same order" }],
  data: obj({ order: ref("Order"), payment: obj({ method: str("ewallet"), status: str("pending"), checkoutUrl: str("https://pg-sandbox.paymaya.com/checkout?id=chk_123") }) }),
});

op("get", "/orders", "Orders", "List my orders (staff see all, with filters)", {
  auth: "user", paged: true, data: list("Order"), codes: [422],
  query: [
    { name: "status", in: "query", schema: S("string", { enum: ["active", "past", "pending_payment", "paid", "preparing", "ready", "completed", "cancelled", "expired"] }) },
    { name: "from", in: "query", schema: S("string", { format: "date" }), description: "Staff: first day (YYYY-MM-DD)" },
    { name: "to", in: "query", schema: S("string", { format: "date" }), description: "Staff: last day (YYYY-MM-DD)" },
    { name: "flagged", in: "query", schema: S("string", { enum: ["true", "false"] }), description: "Staff: only orders with a payment mismatch" },
    { name: "search", in: "query", schema: S("string"), description: "Staff: order number" },
  ],
});
op("get", "/orders/{id}", "Orders", "Get one order", { auth: "user", params: [idParam()], data: ref("Order") });
op("post", "/orders/{id}/cancel", "Orders", "Cancel an unpaid order (a paid order returns 409)", { auth: "user", params: [idParam()], data: ref("Order"), codes: [409] });
op("post", "/orders/{id}/reorder", "Orders", "Put the items of an old order back in the cart", { auth: "user", params: [idParam()], data: S("object") });
op("post", "/orders/{id}/reconcile", "Orders", "Ask the gateway for the real payment status (missed-webhook recovery)", { auth: "user", params: [idParam()], data: ref("Order"), codes: [409, 503] });
op("post", "/orders/{id}/retry-payment", "Orders", "New payment session after a failed attempt", { auth: "user", params: [idParam()], data: obj({ order: ref("Order"), payment: S("object") }), codes: [403, 409, 503] });
op("patch", "/orders/{id}/status", "Orders", "Move an order through preparing, ready, completed (admin/barista)", { auth: "floor", params: [idParam()], body: obj({ status: { type: "string", enum: ["preparing", "ready", "completed", "cancelled"], example: "preparing" } }, ["status"]), data: ref("Order"), codes: [409, 422] });

op("get", "/payments/sandbox/{sessionId}", "Payments", "Mock hosted payment page (development only, HTML)", { auth: "public", params: [{ name: "sessionId", in: "path", required: true, schema: S("string") }], raw: "text/html" });
for (const action of ["pay", "cancel", "fail"]) op("post", `/payments/sandbox/{sessionId}/${action}`, "Payments", `Mock page: customer chooses ${action} (development only)`, { auth: "public", params: [{ name: "sessionId", in: "path", required: true, schema: S("string") }], redirect: true });
op("post", "/webhooks/payments", "Webhooks", "Signed payment webhook (HMAC-SHA256 of the raw body in X-Webhook-Signature)", {
  auth: "signature", body: ref("WebhookEvent"), data: ref("WebhookResult"), codes: [401, 422],
  headers: [{ name: "X-Webhook-Signature", in: "header", required: true, schema: S("string"), description: "sha256=<hex HMAC of the raw body using WEBHOOK_SECRET>" }],
});
op("post", "/webhooks/maya", "Webhooks", "Maya callback (secret token in the query; status is re-read from Maya)", {
  auth: "token", body: obj({ id: str("chk_123"), paymentStatus: str("PAYMENT_SUCCESS"), requestReferenceNumber: str("BG-8930-ab12cd") }), data: ref("WebhookResult"), codes: [401],
  query: [{ name: "token", in: "query", required: true, schema: S("string") }],
});

op("get", "/rewards", "Rewards", "Points, tier and streak summary", { auth: "user", data: S("object") });
op("get", "/rewards/catalog", "Rewards", "Rewards that can be redeemed", { auth: "user", data: arr(S("object")) });
op("post", "/rewards/redeem", "Rewards", "Redeem points for a coupon", { auth: "user", body: obj({ rewardId: int(1) }, ["rewardId"]), data: S("object"), ok: 201, codes: [404, 409, 422] });
op("get", "/rewards/coupons", "Rewards", "My reward coupons", { auth: "user", data: arr(S("object")), query: [{ name: "status", in: "query", schema: S("string") }] });
op("get", "/rewards/history", "Rewards", "Points history", { auth: "user", paged: true, data: arr(S("object")) });
op("post", "/rewards/streak/check-in", "Rewards", "Daily streak check-in", { auth: "user", data: S("object") });

op("get", "/notifications", "Notifications", "List notifications", { auth: "user", paged: true, data: list("Notification"), query: [{ name: "unread", in: "query", schema: S("string", { enum: ["true"] }) }] });
op("post", "/notifications/read-all", "Notifications", "Mark all as read", { auth: "user", data: obj({ updated: int(3) }) });
op("patch", "/notifications/{id}/read", "Notifications", "Mark one as read", { auth: "user", params: [idParam()], data: ref("Notification"), codes: [404] });

op("post", "/ai/recommendations", "AI", "AI product discovery assistant (grounded in database products)", { auth: "optional", body: ref("AiRequest"), data: ref("AiResult"), codes: [422, 429, 503], limited: true });
op("get", "/contact/channels", "Contact", "Support channels", { auth: "public", data: arr(S("object")) });
op("post", "/contact", "Contact", "Send a support message", { auth: "optional", body: obj({ name: str("Maya"), email: str("maya@example.com"), message: str("Where is my order?", { minLength: 10 }), channel: str("email"), orderId: int(1) }, ["name", "email", "message"]), data: S("object"), ok: 201, codes: [422, 429], limited: true });

const ERRORS = {
  400: ["BAD_REQUEST", "Malformed request"], 401: ["TOKEN_MISSING", "Missing bearer token"], 403: ["FORBIDDEN", "This action is restricted to store staff"],
  404: ["NOT_FOUND", "Resource not found"], 409: ["CONFLICT", "Conflict or illegal state"], 422: ["VALIDATION_ERROR", "Please fix the highlighted fields"],
  429: ["RATE_LIMITED", "Too many requests. Please wait a moment."], 503: ["SERVICE_UNAVAILABLE", "Service unavailable"],
};
const errorResponse = (status, description) => ({
  description: description || ERRORS[status][1],
  content: { "application/json": { schema: ref("ErrorEnvelope"), example: { success: false, error: { code: ERRORS[status][0], message: ERRORS[status][1] }, requestId: "5b1c9d1e-3b5f-4a52-9a1b-2f3a9c1d7e11" } } },
});
const exampleOf = (schema) => {
  if (!schema) return null;
  if (schema.$ref) return exampleOf(schemas[schema.$ref.split("/").pop()]);
  if (schema.example !== undefined) return schema.example;
  if (schema.type === "array") return [exampleOf(schema.items)].filter((x) => x !== null && x !== undefined);
  if (schema.type === "object" && schema.properties) return Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, exampleOf(v)]));
  return schema.type === "object" ? {} : null;
};

const paths = {};
for (const o of ops) {
  const status = o.ok || 200;
  const responses = {};
  if (status === 204) responses["204"] = { description: "Success, no body" };
  else if (o.raw) responses["200"] = { description: "Success", content: { [o.raw]: { schema: S("string", { format: "binary" }) } } };
  else if (o.redirect) responses["303"] = { description: "Redirects back to the frontend payment page" };
  else {
    const body = { success: true, data: exampleOf(o.data) };
    const schema = obj({ success: bool(true), data: o.data || S("object"), meta: ref("Meta") }, ["success", "data"]);
    if (o.paged) body.meta = { page: 1, limit: 20, total: 20, totalPages: 1, hasNext: false };
    responses[String(status)] = { description: "Success", content: { "application/json": { schema, example: body } } };
  }
  const codes = new Set(o.codes || []);
  if (["user", "staff", "floor"].includes(o.auth)) codes.add(401);
  if (o.auth === "staff" || o.auth === "floor") codes.add(403);
  if ((o.params || []).length && !codes.has(404)) codes.add(404);
  if (o.body) codes.add(422);
  if (o.limited) codes.add(429);
  [...codes].sort().forEach((c) => { responses[String(c)] = errorResponse(c); });

  const params = [...(o.params || []), ...(o.query || []), ...(o.headers || []), ...(o.paged ? pageParams : [])];
  const operation = {
    tags: [o.tag], summary: o.summary,
    operationId: `${o.method}_${o.path.replace(/[{}]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`,
    ...(params.length ? { parameters: params } : {}),
    ...(o.body ? { requestBody: { required: true, content: { "application/json": { schema: o.body, example: exampleOf(o.body) } } } } : {}),
    responses,
  };
  if (["user", "staff", "floor"].includes(o.auth)) operation.security = [{ bearerAuth: [] }];
  if (o.auth === "optional") operation.security = [{}, { bearerAuth: [] }];
  if (o.auth === "staff") operation.description = "Requires the **admin** role. A customer token receives 403.";
  if (o.auth === "floor") operation.description = "Requires the **admin** or **barista** role. Baristas may only set preparing, ready and completed.";
  if (o.auth === "signature") operation.description = "No bearer token. The request is authenticated by the HMAC signature of the raw body. A missing or wrong signature returns 401 and changes nothing. Replaying an event id is a harmless duplicate.";
  paths[o.path] = { ...(paths[o.path] || {}), [o.method]: operation };
}

const spec = {
  openapi: "3.0.3",
  info: {
    title: "Brew Go API", version: "1.0.0",
    description: "REST API for the Brew Go coffee-ordering application (ITPE101 final project). Base path /api/v1. Success: { success, data, meta }. Errors: { success:false, error:{code,message,details}, requestId }.",
  },
  servers: [{ url: "http://localhost:3000/api/v1", description: "Local" }, { url: "{apiUrl}/api/v1", description: "Deployed", variables: { apiUrl: { default: "https://your-api.onrender.com" } } }],
  tags: [...new Set(ops.map((o) => o.tag))].map((name) => ({ name })),
  paths,
  components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "Token from POST /auth/login or /auth/register" } }, schemas },
};

const out = path.join(__dirname, "..");
fs.writeFileSync(path.join(out, "openapi.json"), JSON.stringify(spec, null, 2) + "\n");
try {
  require("child_process").execFileSync("python3", ["-c", "import json,sys,yaml; print(yaml.safe_dump(json.load(open(sys.argv[1])), sort_keys=False, allow_unicode=True))", path.join(out, "openapi.json")], { stdio: ["ignore", fs.openSync(path.join(out, "openapi.yaml"), "w"), "inherit"] });
} catch { console.warn("openapi.yaml not regenerated (needs python3 with PyYAML)"); }
console.log(`openapi.json written: ${ops.length} operations, ${Object.keys(paths).length} paths`);
