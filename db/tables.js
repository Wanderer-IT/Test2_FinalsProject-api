// Maps the application's documents (camelCase objects) to the dedicated Supabase tables (snake_case columns).
// One table per collection, with child tables where a document owns a list (order items, cart items, ...).
// The services keep working with plain objects; only this file knows the column names.

const snake = (s) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const isTimestamp = (col) => col === "at" || col.endsWith("_at");
const iso = (v) => (typeof v === "string" && v ? new Date(v).toISOString() : v);

const PAYMENT_COLUMNS = {
  method: "payment_method", status: "payment_status", provider: "payment_provider", sessionId: "payment_session_id",
  checkoutUrl: "payment_checkout_url", attempts: "payment_attempts", failedAt: "payment_failed_at",
  previousSessions: "payment_previous_sessions", flag: "payment_flag",
};
const PRICING_COLUMNS = { subtotal: "subtotal", discount: "discount", deliveryFee: "delivery_fee", total: "total", currency: "currency" };
const COUPON_COLUMNS = { code: "coupon_code", kind: "coupon_kind", id: "coupon_ref_id", title: "coupon_title" };

const invert = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));

// A spec describes one collection:
//   table     - the Postgres table
//   idCol     - primary key column (almost always "id")
//   renames   - document field -> column, where the plain camelCase -> snake_case rule is not enough
//   omit      - columns that exist in the table but are not part of the document
//   embed     - PostgREST resource embedding added to every select, so children arrive with the parent
//   toRow     - extra column values derived from nested document fields
//   fromRow   - builds nested document fields back from the row (and its embedded children)
const SPECS = {
  users: { table: "users", omit: ["updated_at"], normalize: { email: (v) => String(v).trim().toLowerCase() } },
  sessions: { table: "sessions" },
  branches: { table: "branches" },
  categories: { table: "categories" },
  products: { table: "products", omit: ["updated_at"] },
  productImages: { table: "product_images", idCol: "product_id" },
  favorites: { table: "favorites" },
  rewards: { table: "rewards" },
  userCoupons: { table: "user_coupons" },
  paymentMethods: { table: "payment_methods" },
  ledger: { table: "points_ledger" },
  streaks: { table: "streaks" },
  missionLog: { table: "mission_log", renames: { key: "mission_key" } },
  notifications: { table: "notifications", renames: { read: "is_read" } },
  idempotency: { table: "idempotency_keys" },
  contactMessages: { table: "contact_messages" },
  paymentSessions: { table: "payment_sessions" },
  stockReservations: { table: "stock_reservations" },
  webhookEvents: { table: "webhook_events" },
  stockAdjustments: {
    table: "stock_adjustments",
    actor: true,
  },
  auditLog: {
    table: "audit_log",
    renames: { from: "from_value", to: "to_value" },
    actor: true,
  },

  promoCoupons: {
    table: "promo_coupons",
    normalize: { code: (v) => String(v).toUpperCase() },
    embed: "promo_coupon_uses(id,user_id)",
    children: "usedBy",
  },

  carts: {
    table: "carts",
    embed: "cart_items(*)",
    children: "items",
  },

  orders: {
    table: "orders",
    embed: "order_items(*),order_status_history(*)",
    children: "items,statusHistory",
  },
};

for (const [name, spec] of Object.entries(SPECS)) {
  spec.name = name;
  spec.idCol = spec.idCol || "id";
  spec.renames = spec.renames || {};
  spec.columnToField = invert(spec.renames);
  spec.omit = new Set(spec.omit || []);
  spec.embedTables = new Set((spec.embed ? spec.embed.match(/[a-z_]+(?=\()/g) : []) || []);
}

const spec = (collection) => {
  const s = SPECS[collection];
  if (!s) throw new Error(`Unknown collection "${collection}"`);
  return s;
};

const columnFor = (s, field) => s.renames[field] || snake(field);

// Flattens nested document fields into columns. With `partial`, only the fields present are returned.
function toRow(collection, doc) {
  const s = spec(collection);
  const row = {};
  for (const [field, value] of Object.entries(doc)) {
    if (value === undefined) continue;
    if (field === "id") { if (s.idCol === "id") row.id = value; continue; }
    if (collection === "orders") {
      if (field === "items" || field === "statusHistory") continue;
      if (field === "pricing") { for (const [k, col] of Object.entries(PRICING_COLUMNS)) if (value && value[k] !== undefined) row[col] = value[k]; continue; }
      if (field === "coupon") { for (const col of Object.values(COUPON_COLUMNS)) row[col] = null; if (value) for (const [k, col] of Object.entries(COUPON_COLUMNS)) row[col] = value[k] === undefined ? null : value[k]; continue; }
      if (field === "payment") { for (const col of Object.values(PAYMENT_COLUMNS)) row[col] = null; for (const [k, col] of Object.entries(PAYMENT_COLUMNS)) if (value && value[k] !== undefined) row[col] = value[k]; continue; }
    }
    if (collection === "carts" && field === "items") continue;
    if (collection === "promoCoupons" && field === "usedBy") continue;
    if (s.actor && field === "actor") { row.actor_type = value ? value.type : null; row.actor_id = value && value.id !== undefined ? value.id : null; continue; }
    const col = columnFor(s, field);
    const normalize = s.normalize && s.normalize[field];
    row[col] = value !== null && normalize ? normalize(value) : value;
  }
  return row;
}

function plainFields(s, row) {
  const doc = {};
  for (const [col, value] of Object.entries(row)) {
    if (s.omit.has(col) || s.embedTables.has(col)) continue;
    const field = s.columnToField[col] || camel(col);
    doc[field] = isTimestamp(col) ? iso(value) : value;
  }
  return doc;
}

const byId = (a, b) => a.id - b.id;

function fromRow(collection, row) {
  const s = spec(collection);
  const doc = plainFields(s, row);

  if (s.idCol !== "id") { doc.id = row[s.idCol]; }
  if (s.actor) {
    const { actorType, actorId } = doc;
    delete doc.actorType; delete doc.actorId;
    doc.actor = { type: actorType, id: actorId };
  }

  if (collection === "orders") {
    const pick = (map) => Object.fromEntries(Object.entries(map).map(([k, col]) => [k, row[col]]));
    for (const col of [...Object.values(PRICING_COLUMNS), ...Object.values(COUPON_COLUMNS), ...Object.values(PAYMENT_COLUMNS)]) delete doc[camel(col)];
    doc.pricing = { subtotal: row.subtotal, discount: row.discount, deliveryFee: row.delivery_fee, total: row.total, currency: row.currency };
    doc.coupon = row.coupon_code ? { code: row.coupon_code, kind: row.coupon_kind, id: row.coupon_ref_id, title: row.coupon_title } : null;
    const payment = pick(PAYMENT_COLUMNS);
    for (const optional of ["attempts", "failedAt", "previousSessions", "flag"]) if (payment[optional] === null || payment[optional] === undefined) delete payment[optional];
    if (payment.failedAt) payment.failedAt = iso(payment.failedAt);
    doc.payment = payment;
    delete doc.subtotal; delete doc.discount; delete doc.deliveryFee; delete doc.total; delete doc.currency;
    doc.items = (row.order_items || []).slice().sort(byId).map((i) => ({
      productId: i.product_id, name: i.name, category: i.category, imageUrl: i.image_url, plantBased: i.plant_based,
      quantity: i.quantity, unitPrice: i.unit_price, lineTotal: i.line_total, options: i.options, optionLabels: i.option_labels, note: i.note,
    }));
    doc.statusHistory = (row.order_status_history || []).slice().sort(byId).map((h) => ({
      status: h.status, at: iso(h.at), actor: { type: h.actor_type, id: h.actor_id },
    }));
  }

  if (collection === "carts") {
    doc.items = (row.cart_items || []).slice().sort(byId).map((i) => ({ id: i.id, productId: i.product_id, quantity: i.quantity, options: i.options, note: i.note }));
  }

  if (collection === "promoCoupons") {
    doc.usedBy = (row.promo_coupon_uses || []).slice().sort(byId).map((u) => u.user_id);
  }

  return doc;
}

// Child rows to insert/replace for a document. Each entry: { table, rows } where rows get the parent id added by the caller.
function childRows(collection, doc) {
  if (collection === "orders") {
    return {
      order_items: (doc.items || []).map((i) => ({
        product_id: i.productId, name: i.name, category: i.category === undefined ? null : i.category, image_url: i.imageUrl === undefined ? null : i.imageUrl,
        plant_based: !!i.plantBased, quantity: i.quantity, unit_price: i.unitPrice, line_total: i.lineTotal,
        options: i.options || {}, option_labels: i.optionLabels || [], note: i.note === undefined ? null : i.note,
      })),
      order_status_history: (doc.statusHistory || []).map(historyRow),
    };
  }
  if (collection === "carts") {
    return { cart_items: (doc.items || []).map((i) => ({ id: i.id, product_id: i.productId, quantity: i.quantity, options: i.options || {}, note: i.note || "" })) };
  }
  if (collection === "promoCoupons") {
    return { promo_coupon_uses: (doc.usedBy || []).map((userId) => ({ user_id: userId })) };
  }
  return {};
}

const historyRow = (h) => ({ status: h.status, at: h.at, actor_type: (h.actor && h.actor.type) || "system", actor_id: h.actor && h.actor.id !== undefined ? h.actor.id : null });

// Document path (as used by the repositories: "userId", "payment.sessionId") -> column name.
function whereColumn(collection, path) {
  const s = spec(collection);
  if (collection === "orders") {
    const [head, tail] = path.split(".");
    if (head === "payment" && tail) return PAYMENT_COLUMNS[tail] || `payment_${snake(tail)}`;
    if (head === "pricing" && tail) return PRICING_COLUMNS[tail];
    if (head === "coupon" && tail) return COUPON_COLUMNS[tail];
  }
  if (path.includes(".")) throw new Error(`Unsupported filter path "${path}" on ${collection}`);
  return columnFor(s, path);
}

module.exports = { SPECS, spec, toRow, fromRow, childRows, historyRow, whereColumn, snake, camel };
