const orderService = require("../services/orderService");
const paymentService = require("../services/paymentService");
const config = require("../config");
const { parsePagination, escapeHtml } = require("../utils/helpers");
const { UnprocessableError, ForbiddenError, ConflictError } = require("../utils/errors");
const { ok, noContent } = require("../utils/respond");
const { decorateController } = require("../utils/decorators");

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BARISTA_MAY_SET = ["preparing", "ready", "completed"];

function checkListQuery(query) {
  const errors = [];
  ["from", "to"].forEach((f) => {
    if (query[f] !== undefined && (!DATE.test(query[f]) || Number.isNaN(Date.parse(query[f])))) errors.push({ field: f, message: `${f} must be a date like 2026-11-29` });
  });
  if (query.from && query.to && query.from > query.to) errors.push({ field: "from", message: "from cannot be after to" });
  if (query.status !== undefined && ![...Object.keys(orderService.STATES), "active", "past"].includes(query.status)) {
    errors.push({ field: "status", message: `status must be one of: ${[...Object.keys(orderService.STATES), "active", "past"].join(", ")}` });
  }
  if (query.flagged !== undefined && !["true", "false"].includes(query.flagged)) errors.push({ field: "flagged", message: "flagged must be true or false" });
  if (errors.length) throw new UnprocessableError("Invalid query parameters", "VALIDATION_ERROR", errors);
}

module.exports = decorateController("orders", {
  list: async (req, res) => {
    checkListQuery(req.query);
    const { items, meta } = await orderService.list(req.user, req.query, parsePagination(req.query, { defaultLimit: 10 }));
    ok(res, items, meta);
  },
  get: async (req, res) => ok(res, orderService.toView(await orderService.getRecordFor(req.user, req.params.id))),
  cancel: async (req, res) => ok(res, await orderService.cancel(req.user, req.params.id)),
  reorder: async (req, res) => ok(res, await orderService.reorder(req.user, req.params.id)),
  reconcile: async (req, res) => {
    const order = await orderService.getRecordFor(req.user, req.params.id);
    ok(res, orderService.toView(await paymentService.reconcile(order)));
  },
  retryPayment: async (req, res) => {
    const order = await orderService.getRecordFor(req.user, req.params.id);
    if (order.userId !== req.user.id) throw new ForbiddenError("Only the customer can pay for this order", "FORBIDDEN");
    const result = await paymentService.retry(req.user, order.id);
    ok(res, { order: orderService.toView(result.order), payment: result.payment });
  },
  updateStatus: async (req, res) => {
    const target = req.body.status;
    // Payment states only change through verified gateway events, never by hand (L2-05, L2-06).
    if (target === "paid" || target === "expired" || target === "pending_payment") {
      throw new ConflictError(`Orders cannot be set to "${target}" manually`, "MANUAL_STATUS_NOT_ALLOWED", { allowed: ["preparing", "ready", "completed", "cancelled"] });
    }
    if (req.user.role === "barista" && !BARISTA_MAY_SET.includes(target)) {
      throw new ForbiddenError("Baristas can only move orders through preparing, ready and completed", "FORBIDDEN");
    }
    const order = await orderService.getRecordFor(req.user, req.params.id);
    ok(res, orderService.toView(await orderService.transition(order, target, orderService.actorOf(req.user))));
  },
});
