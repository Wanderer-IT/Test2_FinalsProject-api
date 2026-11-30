const { userCoupons, promoCoupons } = require("../repositories");
const { withLock } = require("../utils/mutex");
const { UnprocessableError, ConflictError, NotFoundError } = require("../utils/errors");
const { nowIso } = require("../utils/helpers");

const countOf = (list, id) => list.filter((x) => x === id).length;
const limitOf = (record) => (record.perCustomerLimit === undefined ? 1 : record.perCustomerLimit);

// Every rejection is HTTP 422 with its own error code and never changes the total (L2-01).
function assertPromoUsable(record, user, subtotal) {
  if (record.active === false) throw new UnprocessableError("This coupon is not active", "COUPON_INACTIVE");
  if (Date.parse(record.expiresAt) < Date.now()) throw new UnprocessableError("This coupon has expired", "COUPON_EXPIRED");
  if (record.usageLimit != null && record.usedBy.length >= record.usageLimit) {
    throw new UnprocessableError("This coupon has been fully redeemed", "COUPON_EXHAUSTED");
  }
  const mine = countOf(record.usedBy, user.id);
  if (mine >= limitOf(record)) {
    throw new UnprocessableError(
      limitOf(record) === 1 ? "You have already used this coupon" : `You can use this coupon at most ${limitOf(record)} times`,
      limitOf(record) === 1 ? "COUPON_ALREADY_USED" : "COUPON_CUSTOMER_LIMIT");
  }
  if (subtotal !== undefined && subtotal < record.minSpend) {
    throw new UnprocessableError(`Spend at least ₱${record.minSpend} to use this coupon`, "COUPON_MIN_SPEND", { minSpend: record.minSpend, subtotal });
  }
}

exports.resolve = async (rawCode, user, subtotal) => {
  const code = String(rawCode).trim().toUpperCase();
  let kind = "reward";
  let record = await userCoupons.findByCode(code);
  if (record && record.userId !== user.id) record = undefined;
  if (!record) {
    kind = "promo";
    record = await promoCoupons.findByCode(code);
  }
  if (!record) throw new UnprocessableError("That coupon code is not valid", "COUPON_INVALID");

  if (kind === "reward") {
    if (Date.parse(record.expiresAt) < Date.now()) throw new UnprocessableError("This coupon has expired", "COUPON_EXPIRED");
    if (record.status === "used") throw new UnprocessableError("You have already used this coupon", "COUPON_ALREADY_USED");
    if (subtotal < record.minSpend) {
      throw new UnprocessableError(`Spend at least ₱${record.minSpend} to use this coupon`, "COUPON_MIN_SPEND", { minSpend: record.minSpend, subtotal });
    }
  } else {
    assertPromoUsable({ ...record, usedBy: record.usedBy || [] }, user, subtotal);
  }
  return { code, kind, id: record.id, title: record.title, type: record.type, value: record.value };
};

const changePromoUsers = (promoId, change) =>
  withLock(`promo:${promoId}`, async () => {
    const promo = await promoCoupons.findById(promoId);
    if (promo) await promoCoupons.update(promo.id, { usedBy: change(promo.usedBy || []) });
  });

// Re-checks the limits inside the lock, so two simultaneous checkouts cannot both take the last use.
exports.markUsed = async (coupon, user, orderId) => {
  if (!coupon) return;
  if (coupon.kind === "reward") {
    await userCoupons.update(coupon.id, { status: "used", usedOrderId: orderId });
    return;
  }
  await withLock(`promo:${coupon.id}`, async () => {
    const promo = await promoCoupons.findById(coupon.id);
    if (!promo) throw new UnprocessableError("That coupon code is not valid", "COUPON_INVALID");
    const usedBy = promo.usedBy || [];
    assertPromoUsable({ ...promo, usedBy }, user);
    await promoCoupons.update(promo.id, { usedBy: [...usedBy, user.id] });
  });
};

exports.release = async (coupon, userId) => {
  if (!coupon) return;
  if (coupon.kind === "reward") { await userCoupons.update(coupon.id, { status: "active", usedOrderId: null }); return; }
  await changePromoUsers(coupon.id, (usedBy) => {
    const i = usedBy.indexOf(userId);
    return i === -1 ? usedBy : [...usedBy.slice(0, i), ...usedBy.slice(i + 1)];
  });
};

// ---- Staff management (CRUD) ----
const view = (c) => ({
  id: c.id, code: c.code, title: c.title, type: c.type, value: c.value, minSpend: c.minSpend, expiresAt: c.expiresAt,
  usageLimit: c.usageLimit == null ? null : c.usageLimit, perCustomerLimit: limitOf(c), active: c.active !== false,
  usageCount: (c.usedBy || []).length,
  remaining: c.usageLimit == null ? null : Math.max(0, c.usageLimit - (c.usedBy || []).length),
  expired: Date.parse(c.expiresAt) < Date.now(), createdAt: c.createdAt || null,
});
exports.toView = view;

const pickFields = (body) => {
  const out = {};
  ["title", "type", "value", "minSpend", "expiresAt", "usageLimit", "perCustomerLimit", "active"].forEach((f) => { if (body[f] !== undefined) out[f] = body[f]; });
  return out;
};

function checkRules(c) {
  const errors = [];
  if (c.type === "percent" && (c.value < 1 || c.value > 100)) errors.push({ field: "value", message: "a percent coupon must be between 1 and 100" });
  if (c.type === "fixed" && c.value < 1) errors.push({ field: "value", message: "a fixed coupon must be at least 1" });
  if (Number.isNaN(Date.parse(c.expiresAt))) errors.push({ field: "expiresAt", message: "expiresAt must be an ISO date such as 2026-12-31T23:59:59Z" });
  if (errors.length) throw new UnprocessableError("Please fix the highlighted fields", "VALIDATION_ERROR", errors);
}

exports.list = async () => (await promoCoupons.findAll()).sort((a, b) => a.code.localeCompare(b.code)).map(view);
exports.get = async (id) => {
  const c = await promoCoupons.findById(id);
  if (!c) throw new NotFoundError("Coupon", "COUPON_NOT_FOUND");
  return view(c);
};
exports.create = async (body) => {
  const code = body.code.trim().toUpperCase();
  if (await promoCoupons.findByCode(code)) throw new ConflictError("A coupon with this code already exists", "COUPON_CODE_TAKEN");
  const data = { usageLimit: null, perCustomerLimit: 1, active: true, minSpend: 0, ...pickFields(body) };
  checkRules(data);
  try {
    return view(await promoCoupons.create({ code, ...data, usedBy: [], createdAt: nowIso() }));
  } catch (error) {
    if (error.code === "DUPLICATE_RECORD") throw new ConflictError("A coupon with this code already exists", "COUPON_CODE_TAKEN");
    throw error;
  }
};
exports.update = async (id, body) => {
  const current = await promoCoupons.findById(id);
  if (!current) throw new NotFoundError("Coupon", "COUPON_NOT_FOUND");
  const changes = pickFields(body);
  checkRules({ ...current, ...changes });
  return view((await promoCoupons.update(id, changes)) || current);
};
exports.remove = async (id) => {
  const current = await promoCoupons.findById(id);
  if (!current) throw new NotFoundError("Coupon", "COUPON_NOT_FOUND");
  if ((current.usedBy || []).length) {
    throw new ConflictError("This coupon has been used. Deactivate it instead of deleting it.", "COUPON_IN_USE");
  }
  await promoCoupons.remove(id);
};
