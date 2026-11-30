const { branches, orders, idempotency } = require("../repositories");
const cartService = require("./cartService");
const couponService = require("./couponService");
const pricingService = require("./pricingService");
const orderService = require("./orderService");
const paymentService = require("./paymentService");
const inventoryService = require("./inventoryService");
const slotService = require("./slotService");
const notificationService = require("./notificationService");
const { acquire } = require("../utils/mutex");
const { nowIso, manilaShift } = require("../utils/helpers");
const { ConflictError, UnprocessableError, BadRequestError } = require("../utils/errors");

const KEY_FORMAT = /^[A-Za-z0-9_.:-]{8,128}$/;

// Facade + composition: the controller calls one method (checkout). The facade is *composed of* collaborators
// (cart, coupons, pricing, inventory, slots, orders, payments) that are injected, instead of inheriting from them.
class CheckoutFacade {
  #deps;

  constructor(deps) { this.#deps = deps; }

  async #validateRules(user, body) {
    const errors = [];
    const branch = await this.#deps.branches.findById(body.branchId || 1);
    if (!branch) errors.push({ field: "branchId", message: "branch does not exist" });
    if (body.fulfillment === "delivery" && body.paymentMethod === "cash") {
      throw new UnprocessableError("Cash is only available for pickup orders", "PAYMENT_METHOD_NOT_ALLOWED", [{ field: "paymentMethod", message: "cash is only available for pickup" }]);
    }
    const deliveryAddress = body.deliveryAddress || user.address;
    if (body.fulfillment === "delivery" && !deliveryAddress) errors.push({ field: "deliveryAddress", message: "deliveryAddress is required for delivery" });
    if (body.fulfillment === "pickup" && body.pickupTime && body.pickupTime !== "ASAP" && branch) {
      const now = manilaShift();
      const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
      const [h, m] = body.pickupTime.split(":").map(Number);
      const wanted = h * 60 + m;
      const [oh, om] = branch.openTime.split(":").map(Number);
      const [ch, cm] = branch.closeTime.split(":").map(Number);
      if (wanted < oh * 60 + om || wanted > ch * 60 + cm) errors.push({ field: "pickupTime", message: `branch is open ${branch.openTime}-${branch.closeTime}` });
      else if (wanted < nowMinutes + 10) errors.push({ field: "pickupTime", message: "pickupTime must be at least 10 minutes from now" });
    }
    if (errors.length) throw new UnprocessableError("Please fix the highlighted fields", "VALIDATION_ERROR", errors);
    return { branch, deliveryAddress };
  }

  async checkout(user, body, idempotencyKey) {
    const d = this.#deps;
    if (!idempotencyKey) throw new BadRequestError("The Idempotency-Key header is required for checkout", "IDEMPOTENCY_KEY_REQUIRED");
    if (!KEY_FORMAT.test(idempotencyKey)) throw new BadRequestError("Idempotency-Key must be 8-128 characters (letters, numbers, - _ . :)", "IDEMPOTENCY_KEY_INVALID");

    // The same key + same body returns the same order; the same key + different body is rejected (L2-08).
    const fingerprint = JSON.stringify(body, Object.keys(body).sort());
    const previous = await d.idempotency.find(user.id, idempotencyKey);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new ConflictError("This Idempotency-Key was already used with a different request", "IDEMPOTENCY_KEY_REUSED");
      return { replayed: true, data: previous.response };
    }

    const cart = await d.cart.getCart(user);
    const lines = await d.cart.buildLines(cart);
    if (!lines.length) throw new ConflictError("Your cart is empty", "CART_EMPTY");
    await d.inventory.assertAvailable(lines);
    const { branch, deliveryAddress } = await this.#validateRules(user, body);

    // Prices, discounts and totals are always recomputed from database records. Client-sent amounts are not read (L2-02).
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
    const couponCode = body.couponCode || cart.couponCode;
    const coupon = couponCode ? await d.coupons.resolve(couponCode, user, subtotal) : null;
    const pricing = d.pricing.quote(lines, body.fulfillment, coupon);

    const wantsSlot = body.fulfillment === "pickup" && body.pickupTime && body.pickupTime !== "ASAP";
    const slot = wantsSlot ? d.slots.slotFor(body.pickupTime) : null;
    const releaseSlot = slot ? await acquire(`slot:${branch.id}:${slot}`) : null;

    let order;
    let session;
    let couponUsed = false;
    let taken;
    try {
      if (slot) await d.slots.assertAvailable(branch, body.pickupTime);
      taken = await d.inventory.take(lines);
      try {
        order = await d.orders.create({
          user, lines, pricing, coupon, fulfillment: body.fulfillment, branch, pickupSlot: slot,
          pickupTime: body.pickupTime, deliveryAddress, paymentMethod: body.paymentMethod, note: body.note,
        });
        await d.inventory.reserve(order, lines, { committed: body.paymentMethod === "cash" });
        await d.coupons.markUsed(coupon, user, order.id);
        couponUsed = Boolean(coupon);
        session = await d.payments.forMethod(body.paymentMethod).start(order, d.payments.buyerFor(user));
      } catch (error) {
        if (order) await d.orders.discard(order, { couponUsed });
        else await d.inventory.putBack(taken);
        throw error;
      }
    } finally {
      if (releaseSlot) releaseSlot();
    }

    if (session) {
      order.payment = { ...order.payment, provider: d.payments.providerName(), sessionId: session.sessionId, checkoutUrl: session.checkoutUrl, attempts: 1 };
      await d.orderRepo.update(order.id, { payment: order.payment });
    }
    await d.cart.clear(user);

    await d.notifications.push(user.id, "order", "Order placed", `${order.orderNumber} was received${session ? ". Complete your payment to start brewing." : ". Pay at the counter when you pick up."}`, { orderId: order.id });

    const data = {
      order: d.orders.toView(order),
      payment: { method: order.payment.method, status: order.payment.status, checkoutUrl: session ? session.checkoutUrl : null },
    };
    await d.idempotency.create({ userId: user.id, key: idempotencyKey, fingerprint, response: data, createdAt: nowIso() });
    return { replayed: false, data };
  }
}

const facade = new CheckoutFacade({
  branches, idempotency, orderRepo: orders,
  cart: cartService, coupons: couponService, pricing: pricingService, orders: orderService,
  payments: paymentService, inventory: inventoryService, slots: slotService, notifications: notificationService,
});

module.exports = facade;
module.exports.CheckoutFacade = CheckoutFacade;
