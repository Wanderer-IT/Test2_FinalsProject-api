const config = require("../config");
const { orders } = require("../repositories");
const { nextId } = require("../db/supabase");
const { withLock } = require("../utils/mutex");
const rewardService = require("./rewardService");
const couponService = require("./couponService");
const cartService = require("./cartService");
const inventory = require("./inventoryService");
const events = require("./orderEvents");
require("./orderListeners");
const { nowIso, paginate, money, manilaDateKey } = require("../utils/helpers");
const { NotFoundError, ConflictError } = require("../utils/errors");

class OrderState {
  constructor(name, next) { this.name = name; this.next = next; }
  canMoveTo(target) { return this.next.includes(target); }
}
// A paid order is never reversed here: refunds are out of scope, so paid -> cancelled is not an allowed transition.
class PendingPaymentState extends OrderState { constructor() { super("pending_payment", ["paid", "cancelled", "expired"]); } }
class PaidState extends OrderState { constructor() { super("paid", ["preparing"]); } }
class PreparingState extends OrderState { constructor() { super("preparing", ["ready"]); } }
class ReadyState extends OrderState { constructor() { super("ready", ["completed"]); } }
class CompletedState extends OrderState { constructor() { super("completed", []); } }
class CancelledState extends OrderState { constructor() { super("cancelled", []); } }
class ExpiredState extends OrderState { constructor() { super("expired", []); } }

const STATES = Object.fromEntries(
  [new PendingPaymentState(), new PaidState(), new PreparingState(), new ReadyState(), new CompletedState(), new CancelledState(), new ExpiredState()].map((s) => [s.name, s])
);
const ACTIVE = ["pending_payment", "paid", "preparing", "ready"];
const PAST = ["completed", "cancelled", "expired"];

const SYSTEM = { type: "system", id: null };
const actorOf = (user) => (user ? { type: user.role === "admin" || user.role === "barista" ? user.role : "customer", id: user.id } : SYSTEM);

exports.STATES = STATES;
exports.SYSTEM = SYSTEM;
exports.actorOf = actorOf;

exports.create = async ({ user, lines, pricing, coupon, fulfillment, branch, pickupTime, deliveryAddress, paymentMethod, note, pickupSlot }) => {
  const orderNumber = `BG-${await nextId("orderNumber", 8921)}`;
  const isCash = paymentMethod === "cash";
  const status = isCash ? "preparing" : "pending_payment";
  const now = nowIso();
  return orders.create({
    orderNumber, userId: user.id, status,
    fulfillment, branchId: branch.id, branchName: branch.name,
    pickupTime: fulfillment === "pickup" ? pickupTime || "ASAP" : null,
    pickupSlot: fulfillment === "pickup" ? pickupSlot || null : null,
    deliveryAddress: fulfillment === "delivery" ? deliveryAddress : null,
    note: note || null,
    items: lines.map((l) => ({
      productId: l.productId, name: l.name, category: l.category, imageUrl: l.imageUrl, plantBased: l.plantBased,
      quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, options: l.options, optionLabels: l.optionLabels, note: l.note,
    })),
    pricing,
    coupon: coupon ? { code: coupon.code, kind: coupon.kind, id: coupon.id, title: coupon.title } : null,
    payment: { method: paymentMethod, status: isCash ? "pay_on_pickup" : "pending", provider: null, sessionId: null, checkoutUrl: null },
    pointsEarned: 0,
    estimatedMinutes: fulfillment === "delivery" ? config.deliveryEtaMinutes : config.pickupEtaMinutes,
    statusHistory: isCash
      ? [{ status: "pending_payment", at: now, actor: actorOf(user) }, { status, at: now, actor: actorOf(user) }]
      : [{ status, at: now, actor: actorOf(user) }],
    createdAt: now, updatedAt: now,
  });
};

function paymentAfter(order, target, previous) {
  const payment = { ...order.payment };
  if (target === "paid" || (target === "completed" && payment.method === "cash")) payment.status = "paid";
  if (target === "cancelled") payment.status = "cancelled";
  if (target === "expired") payment.status = "expired";
  return payment;
}

async function runSideEffects(order, target) {
  let pointsEarned;
  if (target === "paid" || (target === "completed" && order.payment.method === "cash")) {
    pointsEarned = await rewardService.onOrderPaid(order);
  }
  if (target === "paid") await inventory.commit(order.id);
  if (target === "cancelled" || target === "expired") {
    await inventory.release(order, target);
    await couponService.release(order.coupon, order.userId);
  }
  return pointsEarned;
}

async function move(order, target, actor = SYSTEM) {
  const state = STATES[order.status];
  if (!state.canMoveTo(target)) {
    throw new ConflictError(`An order that is "${order.status}" cannot become "${target}"`, "ILLEGAL_ORDER_STATE", { from: order.status, to: target, allowed: state.next });
  }
  const previous = order.status;
  const updatedAt = nowIso();
  const changes = {
    status: target, updatedAt,
    statusHistory: [...order.statusHistory, { status: target, at: updatedAt, actor }],
    payment: paymentAfter(order, target, previous),
  };
  let saved = await orders.update(order.id, changes);
  const pointsEarned = await runSideEffects({ ...order, ...changes }, target);
  if (pointsEarned !== undefined) saved = await orders.update(order.id, { pointsEarned });
  await events.publish("order.status_changed", { order: saved || { ...order, ...changes }, from: previous, to: target, actor });
  return saved;
}

exports.withOrder = (id, fn) =>
  withLock(`order:${id}`, async () => {
    const fresh = await orders.findById(id);
    if (!fresh) throw new NotFoundError("Order", "ORDER_NOT_FOUND");
    return fn(fresh);
  });
exports.moveLocked = move;
exports.transition = (order, target, actor = SYSTEM) => exports.withOrder(order.id, (fresh) => move(fresh, target, actor));

// Used only when checkout fails half-way: nothing was shown to the customer, so the record is removed.
exports.discard = async (order, { couponUsed = true } = {}) => {
  await inventory.release(order, "checkout_failed", { force: true });
  await inventory.discard(order.id);
  if (couponUsed) await couponService.release(order.coupon, order.userId);
  await orders.remove(order.id);
};

exports.getRecordFor = async (user, id) => {
  const order = await orders.findById(id);
  if (!order || (order.userId !== user.id && !isStaff(user))) throw new NotFoundError("Order", "ORDER_NOT_FOUND");
  return order;
};

function etaMinutes(order) {
  if (!ACTIVE.includes(order.status) || order.pickupTime && order.pickupTime !== "ASAP") return null;
  const left = Math.ceil((Date.parse(order.createdAt) + order.estimatedMinutes * 60000 - Date.now()) / 60000);
  return Math.max(0, left);
}

exports.toView = (order) => {
  const payment = { ...order.payment };
  if (order.status !== "pending_payment") delete payment.checkoutUrl;
  return {
    id: order.id, orderNumber: order.orderNumber, status: order.status,
    isActive: ACTIVE.includes(order.status),
    fulfillment: order.fulfillment, branchId: order.branchId, branchName: order.branchName,
    pickupTime: order.pickupTime, pickupSlot: order.pickupSlot || null, deliveryAddress: order.deliveryAddress, note: order.note,
    items: order.items, itemCount: order.items.reduce((s, i) => s + i.quantity, 0),
    pricing: order.pricing, coupon: order.coupon ? { code: order.coupon.code, title: order.coupon.title } : null,
    payment, pointsEarned: order.pointsEarned,
    etaMinutes: etaMinutes(order), canCancel: STATES[order.status].canMoveTo("cancelled"),
    pickupCode: order.orderNumber,
    statusHistory: order.statusHistory, createdAt: order.createdAt, updatedAt: order.updatedAt,
  };
};

const ORDER_STATUS_LIST = Object.keys(STATES);
const isStaff = (user) => user.role === "admin" || user.role === "barista";

exports.list = async (user, { status, from, to, flagged, search }, paging) => {
  const mine = isStaff(user) ? await orders.findAll() : await orders.findByUser(user.id);
  const wanted = status === "active" ? ACTIVE : status === "past" ? PAST : ORDER_STATUS_LIST.includes(status) ? [status] : null;
  const term = search ? String(search).trim().toUpperCase() : "";
  const filtered = mine
    .filter((o) => !wanted || wanted.includes(o.status))
    .filter((o) => !from || manilaDateKey(new Date(o.createdAt)) >= from)
    .filter((o) => !to || manilaDateKey(new Date(o.createdAt)) <= to)
    .filter((o) => flagged !== "true" || (o.payment && o.payment.flag))
    .filter((o) => !term || o.orderNumber.includes(term))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const { items, meta } = paginate(filtered, paging);

  const year = new Date().getFullYear();
  const thisYear = mine.filter((o) => new Date(o.createdAt).getFullYear() === year && o.status !== "cancelled");
  meta.counts = { active: mine.filter((o) => ACTIVE.includes(o.status)).length, past: mine.filter((o) => PAST.includes(o.status)).length };
  meta.summary = {
    ordersThisYear: thisYear.length,
    totalSpent: money(thisYear.reduce((s, o) => s + o.pricing.total, 0)),
    pointsCollected: thisYear.reduce((s, o) => s + o.pointsEarned, 0),
    tier: rewardService.tierFor(user.lifetimePoints),
  };
  return { items: items.map(exports.toView), meta };
};

exports.cancel = async (user, id) => {
  const order = await exports.getRecordFor(user, id);
  if (order.userId !== user.id && user.role !== "admin") throw new NotFoundError("Order", "ORDER_NOT_FOUND");
  return exports.toView(await exports.transition(order, "cancelled", actorOf(user)));
};

exports.reorder = async (user, id) => {
  const order = await exports.getRecordFor(user, id);
  const skipped = [];
  for (const item of order.items) {
    try {
      await cartService.addItem(user, { productId: item.productId, quantity: item.quantity, options: item.options, note: item.note || undefined });
    } catch (err) {
      if (!err.status || err.status >= 500) throw err;
      skipped.push({ productId: item.productId, name: item.name, reason: err.code || "UNKNOWN" });
    }
  }
  return { cart: await cartService.getView(user), skipped };
};
