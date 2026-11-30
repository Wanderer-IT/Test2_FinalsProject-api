const events = require("./orderEvents");
const notificationService = require("./notificationService");
const { auditLog } = require("../repositories");
const { nowIso } = require("../utils/helpers");

const TITLES = {
  paid: ["Payment received", "We got your payment. Your order is in the queue."],
  preparing: ["Preparing your brew", "Our baristas are making your order."],
  ready: ["Your order is ready", "Come get it while it's fresh!"],
  completed: ["Order completed", "Enjoy! Thanks for choosing Brew Go."],
  cancelled: ["Order cancelled", "Your order was cancelled."],
  expired: ["Order expired", "We did not receive your payment in time, so the order was released."],
};

// Listener 1: in-app notification for the customer.
events.subscribe("order.status_changed", async ({ order, to }) => {
  if (!TITLES[to]) return;
  const [title, body] = TITLES[to];
  await notificationService.push(order.userId, "order", title, `${order.orderNumber}: ${body}`, { orderId: order.id, status: to });
});

// Listener 2: audit record (who changed what, when).
events.subscribe("order.status_changed", async ({ order, from, to, actor }) => {
  await auditLog.create({ entity: "order", entityId: order.id, action: "status_changed", from, to, actor, at: nowIso() });
});

module.exports = { TITLES };
