const config = require("../config");
const { orders } = require("../repositories");
const inventory = require("./inventoryService");
const { money, nowIso } = require("../utils/helpers");

// Operational summary for staff (L1-12). Every figure is computed from the orders and products tables on each call.
exports.summary = async () => {
  const all = await orders.findAll();
  const paid = all.filter((o) => o.payment && o.payment.status === "paid");
  const byStatus = {};
  all.forEach((o) => { byStatus[o.status] = (byStatus[o.status] || 0) + 1; });
  return {
    generatedAt: nowIso(),
    currency: config.currency,
    totalOrders: all.length,
    paidOrders: paid.length,
    grossSales: money(paid.reduce((sum, o) => sum + o.pricing.total, 0)),
    pendingOrders: all.filter((o) => o.status === "pending_payment").length,
    ordersByStatus: byStatus,
    lowStockThreshold: config.lowStockThreshold,
    lowStock: await inventory.lowStock(),
    flaggedPayments: all.filter((o) => o.payment && o.payment.flag).map((o) => ({ id: o.id, orderNumber: o.orderNumber, status: o.status, flag: o.payment.flag })),
  };
};
