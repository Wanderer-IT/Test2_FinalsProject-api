const config = require("../config");
const { orders, auditLog } = require("../repositories");
const orderService = require("./orderService");
const inventory = require("./inventoryService");
const notificationService = require("./notificationService");
const factory = require("./payments/PaymentProviderFactory");
const { nowIso } = require("../utils/helpers");
const { NotFoundError, ConflictError } = require("../utils/errors");

// Facade: controllers and the checkout call this module only. Gateway calls, status mapping, amount/currency
// verification and reconciliation stay behind it, and the concrete provider comes from the factory.
const GATEWAY = { type: "gateway", id: null };
const cents = (n) => Math.round(n * 100);
const provider = () => factory.create();

exports.providerName = () => config.payment.provider;
exports.provider = provider;

exports.forMethod = (method) => (method === "cash"
  ? { start: async () => null }
  : { start: (order, buyer) => provider().createSession(order, buyer) });

exports.buyerFor = (user) => {
  const [firstName, ...rest] = user.fullName.split(" ");
  return { firstName, lastName: rest.join(" ") || firstName, phone: `+63${user.phone.slice(1)}`, email: user.email };
};

async function flagMismatch(order, session) {
  const flag = {
    code: "PAYMENT_MISMATCH", at: nowIso(),
    expectedAmount: order.pricing.total, reportedAmount: session.amount === undefined ? null : session.amount,
    expectedCurrency: config.currency, reportedCurrency: session.currency || null, sessionId: session.sessionId,
  };
  console.warn(`[payments] mismatch for ${order.orderNumber}: expected ${flag.expectedAmount} ${flag.expectedCurrency}, gateway reported ${flag.reportedAmount} ${flag.reportedCurrency}. Not marking as paid.`);
  await orders.update(order.id, { payment: { ...order.payment, flag } });
  await auditLog.create({ entity: "order", entityId: order.id, action: "payment_mismatch", detail: flag, actor: GATEWAY, at: nowIso() });
}

// Caller must hold the order lock.
async function applyLocked(fresh, session, actor = GATEWAY) {
  if (!session || fresh.status !== "pending_payment") return false;
  if (session.status === "paid") {
    // Fail closed (L2-09, S-08): a gateway answer without amount or currency cannot be verified, so it is flagged, not paid.
    const amountBad = session.amount === undefined || cents(session.amount) !== cents(fresh.pricing.total);
    const currencyBad = session.currency === undefined || String(session.currency).toUpperCase() !== config.currency;
    if (amountBad || currencyBad) { await flagMismatch(fresh, session); return false; }
    await orderService.moveLocked(fresh, "paid", actor);
    return true;
  }
  if (session.status === "cancelled") {
    await orderService.moveLocked(fresh, "cancelled", actor);
    return true;
  }
  if (session.status === "failed" && fresh.payment.status !== "failed") {
    // Failed attempt: the order stays pending (stock still reserved) so the customer can retry with a new session.
    await orders.update(fresh.id, { payment: { ...fresh.payment, status: "failed", failedAt: nowIso() } });
    await auditLog.create({ entity: "order", entityId: fresh.id, action: "payment_failed", actor, at: nowIso() });
    await notificationService.push(fresh.userId, "order", "Payment failed", `${fresh.orderNumber}: your payment did not go through. You can try again.`, { orderId: fresh.id });
    return true;
  }
  return false;
}

const applySession = (order, session, actor) => {
  if (!session || order.status !== "pending_payment") return false;
  return orderService.withOrder(order.id, (fresh) => applyLocked(fresh, session, actor));
};

exports.handleWebhook = async ({ sessionId, reference }) => {
  const baseNumber = reference && String(reference).match(/^BG-\d+/);
  const order = (sessionId && (await orders.findBySession(sessionId))) || (baseNumber && (await orders.findByNumber(baseNumber[0])));
  if (!order || !order.payment.sessionId) return { applied: false, order: null };
  // The webhook body is never trusted: status, amount and currency are read from the gateway itself (S-08).
  const applied = await applySession(order, await provider().getSession(order.payment.sessionId));
  return { applied, order: await orders.findById(order.id) };
};

// Missed-webhook recovery: called by the return page, by admins, and by the sweeper.
exports.reconcile = async (order, actor = GATEWAY) => {
  if (!order.payment.sessionId) throw new ConflictError("This order has no online payment to verify", "NO_PAYMENT_SESSION");
  await applySession(order, await provider().getSession(order.payment.sessionId), actor);
  return orders.findById(order.id);
};

// New payment session for an unpaid order whose attempt failed (L2-07).
exports.retry = (user, orderId) =>
  orderService.withOrder(orderId, async (fresh) => {
    if (fresh.status !== "pending_payment") throw new ConflictError(`An order that is "${fresh.status}" cannot be paid`, "ORDER_NOT_PAYABLE");
    if (fresh.payment.method === "cash" || !fresh.payment.sessionId) throw new ConflictError("This order has no online payment to retry", "NO_PAYMENT_SESSION");
    const previous = await provider().getSession(fresh.payment.sessionId);
    if (previous && previous.status === "paid") {
      await applyLocked(fresh, previous);
      throw new ConflictError("This order has already been paid", "ORDER_ALREADY_PAID");
    }
    if (previous && previous.status === "active") {
      return { order: fresh, payment: { method: fresh.payment.method, status: fresh.payment.status, checkoutUrl: fresh.payment.checkoutUrl, reused: true } };
    }
    const session = await provider().createSession(fresh, exports.buyerFor(user));
    const payment = {
      ...fresh.payment, provider: provider().name, sessionId: session.sessionId, checkoutUrl: session.checkoutUrl,
      status: "pending", failedAt: null, attempts: (fresh.payment.attempts || 1) + 1,
      previousSessions: [...(fresh.payment.previousSessions || []), fresh.payment.sessionId],
    };
    const saved = await orders.update(fresh.id, { payment });
    await inventory.extend(fresh.id);
    return { order: saved, payment: { method: payment.method, status: payment.status, checkoutUrl: payment.checkoutUrl, reused: false } };
  });

// Abandoned checkouts: ask the gateway first (the customer may have paid and the webhook got lost), then expire.
exports.sweepStale = async (now = Date.now()) => {
  const limit = config.payment.pendingExpiryMinutes * 60000;
  const pending = await orders.findByStatus("pending_payment");
  const stale = [];
  for (const o of pending) {
    const reservedUntil = await inventory.expiresAtFor(o.id);
    const expiresAt = reservedUntil ? Date.parse(reservedUntil) : Date.parse(o.createdAt) + limit;
    if (expiresAt < now) stale.push(o);
  }
  for (const order of stale) {
    try {
      const current = order.payment.sessionId ? await exports.reconcile(order) : order;
      if (current.status === "pending_payment") await orderService.transition(current, "expired", orderService.SYSTEM);
    } catch (error) {
      console.error(`[payments] could not sweep ${order.orderNumber}: ${error.message}`);
    }
  }
  return stale.length;
};

// ---- Mock hosted page (development and tests only) ----
const mock = () => factory.create("mock");
exports.getSandboxSession = async (sessionId) => {
  const session = await mock().getSession(sessionId);
  if (!session) throw new NotFoundError("Payment session");
  return session;
};
exports.simulateCustomerAction = async (sessionId, action) => {
  await exports.getSandboxSession(sessionId);
  await mock().simulate(sessionId, action);
  const order = await orders.findBySession(sessionId);
  if (order) await applySession(order, await mock().getSession(sessionId));
  return { order };
};
