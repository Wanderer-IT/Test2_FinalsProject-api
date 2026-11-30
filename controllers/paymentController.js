const paymentService = require("../services/paymentService");
const webhookService = require("../services/webhookService");
const config = require("../config");
const { escapeHtml } = require("../utils/helpers");
const { UnprocessableError, NotFoundError } = require("../utils/errors");
const { ok } = require("../utils/respond");
const { decorateController } = require("../utils/decorators");

const devOnly = () => { if (config.isProduction) throw new NotFoundError("Route", "ROUTE_NOT_FOUND"); };

async function sandboxAction(action, req, res) {
  devOnly();
  const { order } = await paymentService.simulateCustomerAction(req.params.sessionId, action);
  const page = action === "pay" ? "success" : "cancelled";
  res.redirect(303, `${config.frontendUrl}/payment/${page}?orderId=${order ? order.id : ""}`);
}

module.exports = decorateController("payments", {
  sandboxPage: async (req, res) => {
    devOnly();
    const s = await paymentService.getSandboxSession(req.params.sessionId);
    const base = `/api/v1/payments/sandbox/${encodeURIComponent(s.sessionId)}`;
    const active = s.status === "active";
    res.type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Brew Go Sandbox Checkout</title>
<style>body{font-family:system-ui,sans-serif;background:#fbf2dd;margin:0;display:grid;place-items:center;min-height:100vh}
main{background:#fff;border-radius:20px;padding:28px;max-width:360px;width:90%;box-shadow:0 8px 30px #0002;text-align:center}
button{width:100%;padding:14px;border:0;border-radius:12px;font-size:16px;margin-top:10px;cursor:pointer}
.pay{background:#5b2f1a;color:#fff}.cancel{background:#eee}small{color:#777}</style></head>
<body><main><h1>Brew Go</h1><p><small>SANDBOX - no real money is charged</small></p>
<p>Order <strong>${escapeHtml(s.reference)}</strong></p><h2>\u20B1${escapeHtml(s.amount.toFixed(2))}</h2>
${active ? `<form method="post" action="${base}/pay"><button class="pay" type="submit">Pay now</button></form>
<form method="post" action="${base}/fail"><button class="cancel" type="submit">Simulate failed payment</button></form>
<form method="post" action="${base}/cancel"><button class="cancel" type="submit">Cancel</button></form>` : `<p>This payment session is already <strong>${escapeHtml(s.status)}</strong>.</p>`}
</main></body></html>`);
  },
  sandboxPay: (req, res) => sandboxAction("pay", req, res),
  sandboxCancel: (req, res) => sandboxAction("cancel", req, res),
  sandboxFail: (req, res) => sandboxAction("fail", req, res),
  // Signed webhook: HMAC-SHA256 of the raw body must match X-Webhook-Signature (401 otherwise).
  webhook: async (req, res) => {
    webhookService.verifySignature(req.rawBody, req.get("X-Webhook-Signature"));
    const { id, type, data } = req.body || {};
    if (typeof id !== "string" || !id || typeof type !== "string" || !data || typeof data.sessionId !== "string") {
      throw new UnprocessableError("Invalid webhook payload", "VALIDATION_ERROR", [{ field: "body", message: "expected { id, type, data: { sessionId } }" }]);
    }
    const result = await webhookService.receive({ provider: "gateway", eventId: id, type, sessionId: data.sessionId });
    ok(res, result);
  },
  mayaWebhook: async (req, res) => {
    webhookService.verifyToken(req.query.token);
    const payload = req.body || {};
    if (typeof payload.id !== "string" || !payload.id) return ok(res, { received: true, status: "ignored" });
    const status = String(payload.paymentStatus || payload.status || "event");
    const result = await webhookService.receive({
      provider: "maya", eventId: `${payload.id}:${status}`, type: status, sessionId: payload.id,
      reference: typeof payload.requestReferenceNumber === "string" ? payload.requestReferenceNumber : undefined, known: true,
    });
    ok(res, result);
  },
});
