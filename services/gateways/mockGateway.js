const config = require("../../config");
const PaymentProvider = require("../payments/PaymentProvider");
const { paymentSessions } = require("../../repositories");
const { nextId } = require("../../db/supabase");

// Offline stand-in used for development and automated tests (PAYMENT_PROVIDER=mock). Never used in production.
class MockProvider extends PaymentProvider {
  get name() { return "mock"; }

  async createSession(order) {
    const sessionId = `cs_${await nextId("gatewaySession", 1000)}_${Math.random().toString(36).slice(2, 8)}`;
    await paymentSessions.create({
      sessionId, amount: Math.round(order.pricing.total * 100), currency: config.currency,
      reference: order.orderNumber, status: "active",
    });
    return { sessionId, checkoutUrl: `${config.publicApiUrl}/api/v1/payments/sandbox/${sessionId}`, status: "active" };
  }

  async getSession(sessionId) {
    const s = await paymentSessions.findOne({ sessionId });
    if (!s) return null;
    return { sessionId: s.sessionId, status: s.status, amount: s.amount / 100, currency: s.currency || config.currency, reference: s.reference };
  }

  /** Test helper: what the customer did on the hosted page. */
  async simulate(sessionId, action) {
    const s = await paymentSessions.findOne({ sessionId });
    const next = { pay: "paid", cancel: "cancelled", fail: "failed" }[action];
    if (s && s.status === "active" && next) return paymentSessions.update(s.id, { status: next });
    return s;
  }
}

module.exports = MockProvider;
