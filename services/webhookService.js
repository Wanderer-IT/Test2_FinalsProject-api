const crypto = require("crypto");
const config = require("../config");
const { webhookEvents } = require("../repositories");
const { withLock } = require("../utils/mutex");
const paymentService = require("./paymentService");
const { nowIso } = require("../utils/helpers");
const { UnauthorizedError } = require("../utils/errors");

const KNOWN_TYPES = /^(checkout_session\.)?payment\.(paid|failed|cancelled|expired)$/;

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// HMAC-SHA256 over the RAW request body (S-07). The header is "X-Webhook-Signature: sha256=<hex>".
exports.sign = (rawBody, secret = config.webhookSecret) =>
  crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

exports.verifySignature = (rawBody, header) => {
  const fail = () => new UnauthorizedError("Invalid webhook signature", "WEBHOOK_SIGNATURE_INVALID");
  if (!config.webhookSecret || !header || !rawBody) throw fail();
  const given = String(header).replace(/^sha256=/i, "").trim();
  if (!safeEqual(given, exports.sign(rawBody))) throw fail();
};

// Maya does not sign its callbacks, so its endpoint uses a secret token in the URL. The body is still never trusted:
// the status is always re-read from Maya before an order changes.
exports.verifyToken = (token) => {
  if (!config.webhookSecret || !token || !safeEqual(token, config.webhookSecret)) {
    throw new UnauthorizedError("Invalid webhook token", "WEBHOOK_UNAUTHORIZED");
  }
};

/**
 * Store the event under a unique id, then process it once. A replay of an event that already changed an order
 * returns { duplicate: true } and changes nothing (L2-05). Unknown event types are stored and ignored.
 */
exports.receive = ({ provider, eventId, type, sessionId, reference, known = KNOWN_TYPES.test(type) }) =>
  withLock(`webhook:${provider}:${eventId}`, async () => {
    const key = `${provider}:${eventId}`;
    let event = await webhookEvents.findByEventId(key);
    if (event && event.status === "processed") {
      await webhookEvents.update(event.id, { deliveries: event.deliveries + 1, lastDeliveredAt: nowIso() });
      return { received: true, duplicate: true, applied: false, status: "processed" };
    }
    if (event) {
      event = await webhookEvents.update(event.id, { deliveries: event.deliveries + 1, lastDeliveredAt: nowIso() });
    } else {
      try {
        event = await webhookEvents.create({ eventId: key, provider, type, sessionId: sessionId || null, reference: reference || null, status: "received", deliveries: 1, receivedAt: nowIso() });
      } catch (error) {
        if (error.code === "DUPLICATE_RECORD") return { received: true, duplicate: true, applied: false, status: "processed" };
        throw error;
      }
    }
    if (!known) {
      await webhookEvents.update(event.id, { status: "ignored" });
      return { received: true, duplicate: false, applied: false, status: "ignored" };
    }
    try {
      const { applied, order } = await paymentService.handleWebhook({ sessionId, reference });
      // "processed" = the order is settled (changed now, or already paid/cancelled/expired), so a replay is a plain duplicate.
      const status = applied || (order && order.status !== "pending_payment") ? "processed" : order ? "unverified" : "unmatched";
      await webhookEvents.update(event.id, { status, orderId: order ? order.id : null, processedAt: nowIso() });
      return { received: true, duplicate: false, applied, status };
    } catch (error) {
      console.error(`[webhook] ${key}: ${error.message}`);
      await webhookEvents.update(event.id, { status: "failed", error: String(error.code || error.message).slice(0, 120) });
      return { received: true, duplicate: false, applied: false, status: "failed" };
    }
  });

exports.KNOWN_TYPES = KNOWN_TYPES;
