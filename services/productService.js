const config = require("../config");
const { products, productImages, favorites, carts, categories, orders } = require("../repositories");
const inventory = require("./inventoryService");
const { imagePath } = require("./imageService");
const { buildOptionGroups } = require("./optionTemplates");
const { paginate, nowIso } = require("../utils/helpers");
const { NotFoundError, UnprocessableError, ConflictError } = require("../utils/errors");

const DEFAULT_CATEGORIES = [["hot", "Hot"], ["iced", "Iced"], ["pastries", "Pastries"]];
const isStaff = (user) => Boolean(user && (user.role === "admin" || user.role === "barista"));
const isAdmin = (user) => Boolean(user && user.role === "admin");

const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name),
  newest: (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")) || b.id - a.id,
  price_asc: (a, b) => a.price - b.price,
  price_desc: (a, b) => b.price - a.price,
};

const isAvailable = (p) => p.available && p.stock > 0;

function toView(p, user, favoriteIds) {
  const view = {
    id: p.id, name: p.name, description: p.description, category: p.category,
    price: p.price, currency: config.currency, imageUrl: p.imageUrl,
    isBestSeller: p.isBestSeller, plantBased: p.plantBased, tags: p.tags,
    isAvailable: isAvailable(p), lowStock: p.stock > 0 && p.stock <= 5,
    optionGroups: p.optionGroups,
  };
  if (user) view.isFavorite = Boolean(favoriteIds && favoriteIds.has(p.id));
  if (isStaff(user)) { view.stock = p.stock; view.isActive = p.available !== false; }
  return view;
}

async function toViews(list, user) {
  const favoriteIds = user ? new Set((await favorites.findByUser(user.id)).map((f) => f.productId)) : null;
  return list.map((p) => toView(p, user, favoriteIds));
}

async function categoryList() {
  const stored = await categories.findAll();
  return stored.length ? stored.map((c) => ({ key: c.key, label: c.label })) : DEFAULT_CATEGORIES.map(([key, label]) => ({ key, label }));
}

function parsePrice(query, field, errors) {
  if (query[field] === undefined) return undefined;
  const n = Number(query[field]);
  if (!Number.isFinite(n) || n < 0) { errors.push({ field, message: `${field} must be a number of 0 or more` }); return undefined; }
  return n;
}

exports.list = async (query, paging, user) => {
  const sort = SORTS[query.sort] || SORTS.name;
  const errors = [];
  if (query.sort && !SORTS[query.sort]) errors.push({ field: "sort", message: `sort must be one of: ${Object.keys(SORTS).join(", ")}` });
  if (query.category && !(await categoryList()).some((c) => c.key === query.category)) {
    errors.push({ field: "category", message: `category must be one of: ${(await categoryList()).map((c) => c.key).join(", ")}` });
  }
  const minPrice = parsePrice(query, "minPrice", errors);
  const maxPrice = parsePrice(query, "maxPrice", errors);
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) errors.push({ field: "minPrice", message: "minPrice cannot be greater than maxPrice" });
  if (errors.length) throw new UnprocessableError("Invalid query parameters", "VALIDATION_ERROR", errors);

  const found = (await products.search({
    category: query.category,
    q: query.search,
    bestSeller: query.bestSeller === undefined ? undefined : query.bestSeller === "true",
    availableOnly: query.available === "true",
  }))
    .filter((p) => !p.deletedAt)
    .filter((p) => isStaff(user) || p.available !== false) // inactive products are hidden from customers (L1-03)
    .filter((p) => minPrice === undefined || p.price >= minPrice)
    .filter((p) => maxPrice === undefined || p.price <= maxPrice)
    .sort(sort);
  const { items, meta } = paginate(found, paging);
  return { items: await toViews(items, user), meta };
};

exports.get = async (id, user) => {
  const product = await exports.getRecord(id);
  if (product.available === false && !isStaff(user)) throw new NotFoundError("Product", "PRODUCT_NOT_FOUND");
  return (await toViews([product], user))[0];
};

exports.getRecord = async (id) => {
  const product = await products.findById(id);
  if (!product || product.deletedAt) throw new NotFoundError("Product", "PRODUCT_NOT_FOUND");
  return product;
};

exports.categories = async () => {
  const [list, all] = await Promise.all([categoryList(), products.findAll()]);
  const live = all.filter((p) => !p.deletedAt && p.available !== false);
  return list.map((c) => ({ key: c.key, label: c.label, productCount: live.filter((p) => p.category === c.key).length }));
};

async function assertCategory(key) {
  if (!(await categoryList()).some((c) => c.key === key)) {
    throw new UnprocessableError("Unknown category", "VALIDATION_ERROR", [{ field: "category", message: `category must be one of: ${(await categoryList()).map((c) => c.key).join(", ")}` }]);
  }
}

exports.createCategory = async ({ key, label }) => {
  if ((await categories.findAll({ key })).length) throw new ConflictError("A category with this key already exists", "CATEGORY_EXISTS");
  try { return await categories.create({ key, label, createdAt: new Date().toISOString() }); }
  catch (error) { if (error.code === "DUPLICATE_RECORD") throw new ConflictError("A category with this key already exists", "CATEGORY_EXISTS"); throw error; }
};
exports.updateCategory = async (key, { label }) => {
  const found = (await categories.findAll({ key }))[0];
  if (!found) throw new NotFoundError("Category", "CATEGORY_NOT_FOUND");
  return categories.update(found.id, { label });
};
exports.deleteCategory = async (key) => {
  const found = (await categories.findAll({ key }))[0];
  if (!found) throw new NotFoundError("Category", "CATEGORY_NOT_FOUND");
  if ((await products.findAll({ category: key })).some((p) => !p.deletedAt)) {
    throw new ConflictError("This category still has products. Move or remove them first.", "CATEGORY_NOT_EMPTY");
  }
  await categories.remove(found.id);
};

const adminView = (p) => toView(p, { role: "admin" });

exports.create = async (body, actor = { role: "admin", id: null }) => {
  await assertCategory(body.category);
  const created = await products.create({
    name: body.name, description: body.description || "", category: body.category, price: body.price,
    imageUrl: body.imageUrl || "", stock: 0,
    isBestSeller: body.isBestSeller || false, plantBased: body.plantBased || false,
    available: body.available !== false, tags: body.tags || [],
    optionGroups: buildOptionGroups(body.category, { plantBased: body.plantBased, name: body.name }),
    createdAt: nowIso(),
  });
  if (body.stock > 0) await inventory.adjust(created.id, { setTo: body.stock, reason: body.stockReason || "Initial stock" }, { type: actor.role, id: actor.id });
  const withStock = await products.findById(created.id);
  const product = body.imageUrl ? withStock : (await products.update(created.id, { imageUrl: imagePath(created.id) })) || withStock;
  return adminView(product);
};

exports.replace = async (id, body, actor = { role: "admin", id: null }) => {
  const current = await exports.getRecord(id);
  await assertCategory(body.category);
  if (body.stock !== current.stock) await inventory.adjust(current.id, { setTo: body.stock, reason: body.stockReason || "Product edit" }, { type: actor.role, id: actor.id });
  const p = await products.update(id, {
    name: body.name, description: body.description || "", category: body.category, price: body.price,
    imageUrl: body.imageUrl || imagePath(id),
    isBestSeller: body.isBestSeller || false, plantBased: body.plantBased || false,
    available: body.available !== false, tags: body.tags || [],
    optionGroups: buildOptionGroups(body.category, { plantBased: body.plantBased, name: body.name }),
  });
  return adminView(p);
};

exports.patch = async (id, body, actor = { role: "admin", id: null }) => {
  const current = await exports.getRecord(id);
  const fields = ["name", "description", "category", "price", "imageUrl", "isBestSeller", "plantBased", "available", "tags"];
  const changes = {};
  fields.forEach((f) => { if (body[f] !== undefined) changes[f] = body[f]; });
  if (body.category !== undefined) await assertCategory(body.category);
  if (body.stock !== undefined && body.stock !== current.stock) {
    await inventory.adjust(current.id, { setTo: body.stock, reason: body.stockReason || "Product edit" }, { type: actor.role, id: actor.id });
  }
  if (body.category !== undefined || body.plantBased !== undefined || body.name !== undefined) {
    const next = { ...current, ...changes };
    changes.optionGroups = buildOptionGroups(next.category, { plantBased: next.plantBased, name: next.name });
  }
  const p = (Object.keys(changes).length ? await products.update(id, changes) : await products.findById(id)) || current;
  return adminView(p);
};

// Products that appear in an order are soft-deleted so order history is never orphaned (L1-09).
exports.remove = async (id) => {
  const product = await exports.getRecord(id);
  const productId = product.id;
  const inOrders = (await orders.findAll()).some((o) => o.items.some((i) => i.productId === productId));
  if (inOrders) await products.update(productId, { deletedAt: nowIso(), available: false });
  else {
    await products.remove(productId);
    await productImages.remove(productId);
  }
  await favorites.removeWhere({ productId });
  const affected = (await carts.findAll()).filter((c) => c.items.some((i) => i.productId === productId));
  await Promise.all(affected.map((c) => carts.update(c.id, { items: c.items.filter((i) => i.productId !== productId) })));
  return { softDeleted: inOrders };
};

exports.resolveOptions = (product, selected = {}) => {
  const errors = [];
  const groupKeys = product.optionGroups.map((g) => g.key);
  Object.keys(selected).forEach((key) => {
    if (!groupKeys.includes(key)) errors.push({ field: `options.${key}`, message: `${key} is not an option for ${product.name}` });
  });
  const normalized = {};
  const labels = [];
  let priceDelta = 0;
  product.optionGroups.forEach((group) => {
    const value = selected[group.key] === undefined ? group.choices[0].value : String(selected[group.key]);
    const choice = group.choices.find((c) => c.value === value);
    if (!choice) {
      errors.push({ field: `options.${group.key}`, message: `${group.label} must be one of: ${group.choices.map((c) => c.value).join(", ")}` });
      return;
    }
    normalized[group.key] = choice.value;
    priceDelta += choice.priceDelta;
    if (choice.priceDelta > 0 || !["none", "no", "regular"].includes(choice.value)) labels.push(choice.label);
  });
  if (errors.length) throw new UnprocessableError("Some options are not valid", "INVALID_OPTION", errors);
  return { options: normalized, labels, priceDelta, unitPrice: product.price + priceDelta };
};

exports.isAvailable = isAvailable;
exports.isStaff = isStaff;
exports.categoryKeys = async () => (await categoryList()).map((c) => c.key);
exports.toView = toView;
exports.toViews = toViews;
