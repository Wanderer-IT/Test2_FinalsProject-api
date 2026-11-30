const config = require("../config");
const { products, stockReservations, stockAdjustments } = require("../repositories");
const { withLock } = require("../utils/mutex");
const { nowIso } = require("../utils/helpers");
const { ConflictError, UnprocessableError } = require("../utils/errors");

const stockProblem = (problems) => new ConflictError("Some items are no longer available in the quantity you chose", "INSUFFICIENT_STOCK", problems);

// Inventory is a collaborator of the checkout (composition): it owns stock rules and reservations.
// Stock is only ever changed through Postgres-side conditional updates (the adjust_column database function), so it can never go below 0
// even when two checkouts race for the last unit (L2-03).
class InventoryService {
  constructor({ productsRepo = products, reservationsRepo = stockReservations, adjustmentsRepo = stockAdjustments } = {}) {
    this.products = productsRepo;
    this.reservations = reservationsRepo;
    this.adjustments = adjustmentsRepo;
  }

  static need(lines) {
    const need = new Map();
    lines.forEach((l) => need.set(l.productId, (need.get(l.productId) || 0) + l.quantity));
    return need;
  }

  async assertAvailable(lines) {
    const need = InventoryService.need(lines);
    const found = await this.products.findByIds([...need.keys()]);
    const byId = new Map(found.map((p) => [p.id, p]));
    const problems = [];
    need.forEach((qty, productId) => {
      const p = byId.get(productId);
      if (!p || !p.available || p.deletedAt || p.stock < qty) {
        problems.push({ productId, name: p ? p.name : "Unknown product", requested: qty, available: p && p.available && !p.deletedAt ? p.stock : 0 });
      }
    });
    if (problems.length) throw stockProblem(problems);
  }

  /** Atomically take stock for every line; rolls back what it took if any line cannot be satisfied. */
  async take(lines) {
    const taken = [];
    for (const [productId, quantity] of InventoryService.need(lines)) {
      const left = await this.products.adjust(productId, "stock", -quantity, 0);
      if (left === null || left === undefined) {
        await this.putBack(taken);
        const name = (lines.find((l) => l.productId === productId) || {}).name;
        throw stockProblem([{ productId, name, requested: quantity, available: 0 }]);
      }
      taken.push({ productId, quantity });
    }
    return taken;
  }

  putBack(taken) {
    return Promise.all(taken.map((t) => this.products.adjust(t.productId, "stock", t.quantity)));
  }

  /** Record the reservation (order, product, quantity, expiry) for stock that take() already removed. */
  async reserve(order, lines, { committed = false } = {}) {
    const expiresAt = new Date(Date.now() + config.payment.pendingExpiryMinutes * 60000).toISOString();
    for (const [productId, quantity] of InventoryService.need(lines)) {
      await this.reservations.create({
        orderId: order.id, productId, quantity, status: committed ? "committed" : "active",
        expiresAt, createdAt: nowIso(),
      });
    }
    return expiresAt;
  }

  async extend(orderId) {
    const expiresAt = new Date(Date.now() + config.payment.pendingExpiryMinutes * 60000).toISOString();
    for (const r of await this.reservations.findByOrder(orderId)) {
      if (r.status === "active") await this.reservations.update(r.id, { expiresAt });
    }
    return expiresAt;
  }

  /** Payment confirmed (or cash order accepted): the reserved stock is now sold. */
  async commit(orderId) {
    for (const r of await this.reservations.findByOrder(orderId)) {
      if (r.status === "active") await this.reservations.update(r.id, { status: "committed" });
    }
  }

  /** Cancelled / failed / expired: give the stock back exactly once. */
  release(order, reason = "released", { force = false } = {}) {
    return withLock(`inventory:${order.id}`, async () => {
      const found = await this.reservations.findByOrder(order.id);
      if (!found.length) {
        // Orders created before reservations existed (or a checkout that failed before reserving): use the order items.
        if (force || order.status === "pending_payment" || order.payment?.status === "pending") {
          await this.putBack(order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })));
        }
        return;
      }
      for (const r of found) {
        if (r.status === "released" || (r.status === "committed" && !force)) continue;
        await this.products.adjust(r.productId, "stock", r.quantity);
        await this.reservations.update(r.id, { status: "released", releasedAt: nowIso(), releaseReason: reason });
      }
    });
  }

  async discard(orderId) { await this.reservations.removeWhere({ orderId }); }

  async expiresAtFor(orderId) {
    const active = (await this.reservations.findByOrder(orderId)).filter((r) => r.status === "active");
    return active.length ? active.map((r) => r.expiresAt).sort()[0] : null;
  }

  /** Admin stock change with an audit record: previous value, new value, reason, actor, timestamp (L1-10). */
  adjust(productId, { delta, setTo, reason }, actor) {
    return withLock(`stock:${productId}`, async () => {
      const product = await this.products.findById(productId);
      if (!product || product.deletedAt) return null;
      const previous = product.stock;
      const next = setTo !== undefined ? setTo : previous + delta;
      if (!Number.isInteger(next) || next < 0) {
        throw new UnprocessableError("Stock cannot become negative", "NEGATIVE_STOCK", [{ field: delta !== undefined ? "delta" : "setTo", message: `this would leave ${next} in stock` }]);
      }
      const change = next - previous;
      const left = await this.products.adjust(product.id, "stock", change, 0);
      if (left === null || left === undefined) throw new ConflictError("Stock changed while adjusting, please retry", "STOCK_CONFLICT");
      const record = await this.adjustments.create({
        productId: product.id, productName: product.name, previousStock: previous, newStock: left, delta: left - previous,
        reason, actor: { type: actor.type, id: actor.id }, at: nowIso(),
      });
      return record;
    });
  }

  history(productId) { return this.adjustments.findByProduct(productId); }

  async lowStock(threshold = config.lowStockThreshold) {
    return (await this.products.findAll())
      .filter((p) => !p.deletedAt && p.available && p.stock <= threshold)
      .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name))
      .map((p) => ({ id: p.id, name: p.name, category: p.category, stock: p.stock }));
  }
}

module.exports = new InventoryService();
module.exports.InventoryService = InventoryService;
