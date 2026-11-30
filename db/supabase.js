const config = require("../config");
const { ServiceUnavailableError } = require("../utils/errors");

const tables = require("./tables");

const PAGE = 1000;

function assertConfigured() {
  const { url, serviceKey } = config.supabase;
  if (!url || !serviceKey) {
    throw new Error("Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env (see .env.example).");
  }
}

async function request(method, path, { body, prefer } = {}) {
  assertConfigured();
  const { url, serviceKey, timeoutMs } = config.supabase;
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  let res;
  try {
    res = await fetch(`${url}/rest/v1/${path}`, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const why = (err.cause && (err.cause.code || err.cause.message)) || err.message;
    throw databaseError(`Cannot reach Supabase at ${url} (${why}). Check SUPABASE_URL and your internet connection.`);
  }
  const text = await res.text();
  if (res.status === 409 && /"code"\s*:\s*"23505"/.test(text)) {
    // A unique index rejected the row (for example a duplicate webhook event id). Callers decide what that means.
    const duplicate = new Error("Duplicate record");
    duplicate.code = "DUPLICATE_RECORD";
    throw duplicate;
  }
  if (!res.ok) {
    let hint = "";
    if (res.status === 404) hint = " (do the tables and functions exist? run supabase/schema.sql in the Supabase SQL Editor)";
    if (res.status === 401 || res.status === 403) hint = " (check SUPABASE_SERVICE_ROLE_KEY: use the service_role key, not the anon key)";
    throw databaseError(`Supabase ${method} ${path.split("?")[0]} -> ${res.status}: ${text.slice(0, 200)}${hint}`, res.status);
  }
  return text ? JSON.parse(text) : null;
}

function databaseError(message, status) {
  console.error(`[database] ${message}`);
  const error = new ServiceUnavailableError("The database is not reachable right now. Please try again in a moment.", "DATABASE_UNAVAILABLE");
  error.cause = message;
  error.upstreamStatus = status;
  return error;
}

const qs = (pairs) => pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");

const filterValue = (value) => (value === null ? "is.null" : `eq.${value}`);

function whereParams(collection, where = {}) {
  return Object.entries(where).map(([path, value]) => [tables.whereColumn(collection, path), filterValue(value)]);
}

const selectColumns = (spec) => (spec.embed ? `*,${spec.embed}` : "*");

async function select(collection, where = {}, { ids, limit } = {}) {
  const spec = tables.spec(collection);
  const base = [["select", selectColumns(spec)], ...whereParams(collection, where), ["order", `${spec.idCol}.asc`]];
  if (ids) base.push([spec.idCol, `in.(${ids.join(",")})`]);
  const records = [];
  for (let offset = 0; ; offset += PAGE) {
    const size = limit === undefined ? PAGE : Math.min(PAGE, limit - records.length);
    const page = await request("GET", `${spec.table}?${qs([...base, ["limit", size], ["offset", offset]])}`);
    records.push(...page.map((row) => tables.fromRow(collection, row)));
    if (page.length < size || (limit !== undefined && records.length >= limit)) break;
  }
  return records;
}

async function insertChildren(collection, parentId, doc) {
  const parentColumn = collection === "orders" ? "order_id" : collection === "carts" ? "cart_id" : "coupon_id";
  for (const [table, rows] of Object.entries(tables.childRows(collection, doc))) {
    if (rows.length) await request("POST", table, { body: rows.map((r) => ({ ...r, [parentColumn]: parentId })), prefer: "return=minimal" });
  }
}

// Inserts one document: the parent row first, then its child rows. If a child insert fails the parent is removed again,
// so a half-written order or cart is never left behind.
async function insert(collection, data) {
  const spec = tables.spec(collection);
  const rows = await request("POST", `${spec.table}?select=${spec.idCol}`, { body: tables.toRow(collection, data), prefer: "return=representation" });
  const id = rows[0][spec.idCol];
  try {
    await insertChildren(collection, id, data);
  } catch (err) {
    await request("DELETE", `${spec.table}?${spec.idCol}=eq.${id}`, { prefer: "return=minimal" }).catch(() => {});
    throw err;
  }
  return (await select(collection, {}, { ids: [id], limit: 1 }))[0];
}

async function replaceChildren(table, parentColumn, parentId, rows) {
  await request("DELETE", `${table}?${parentColumn}=eq.${parentId}`, { prefer: "return=minimal" });
  if (rows.length) await request("POST", table, { body: rows.map((r) => ({ ...r, [parentColumn]: parentId })), prefer: "return=minimal" });
}

async function updateChildren(collection, id, changes) {
  if (collection === "orders") {
    if (changes.items !== undefined) throw new Error("Order items cannot be changed after the order is created.");
    if (changes.statusHistory !== undefined) {
      const existing = await request("GET", `order_status_history?${qs([["select", "id"], ["order_id", `eq.${id}`]])}`);
      const added = changes.statusHistory.slice(existing.length).map((h) => ({ ...tables.historyRow(h), order_id: id }));
      if (added.length) await request("POST", "order_status_history", { body: added, prefer: "return=minimal" });
    }
  } else if (collection === "carts" && changes.items !== undefined) {
    const rows = tables.childRows("carts", { items: changes.items }).cart_items.map((r) => ({ ...r, cart_id: id }));
    const keep = rows.map((r) => r.id);
    const existing = await request("GET", `cart_items?${qs([["select", "id"], ["cart_id", `eq.${id}`]])}`);
    const gone = existing.map((r) => r.id).filter((x) => !keep.includes(x));
    if (gone.length) await request("DELETE", `cart_items?${qs([["id", `in.(${gone.join(",")})`]])}`, { prefer: "return=minimal" });
    if (rows.length) await request("POST", "cart_items?on_conflict=id", { body: rows, prefer: "resolution=merge-duplicates,return=minimal" });
  } else if (collection === "promoCoupons" && changes.usedBy !== undefined) {
    await replaceChildren("promo_coupon_uses", "coupon_id", id, changes.usedBy.map((userId) => ({ user_id: userId })));
  }
}

// Applies a partial change to one document. Returns the saved document, or undefined when it does not exist.
async function update(collection, id, changes) {
  const spec = tables.spec(collection);
  const patch = tables.toRow(collection, changes);
  delete patch.id;
  if (Object.keys(patch).length) {
    const rows = await request("PATCH", `${spec.table}?${spec.idCol}=eq.${Number(id)}&select=${spec.idCol}`, { body: patch, prefer: "return=representation" });
    if (!rows.length) return undefined;
  } else if (!(await select(collection, {}, { ids: [Number(id)], limit: 1 })).length) {
    return undefined;
  }
  await updateChildren(collection, Number(id), changes);
  return (await select(collection, {}, { ids: [Number(id)], limit: 1 }))[0];
}

async function remove(collection, where = {}, { ids } = {}) {
  if (!ids && Object.keys(where).length === 0) throw new Error("remove() needs a filter: refusing to delete a whole collection");
  const spec = tables.spec(collection);
  const pairs = whereParams(collection, where);
  if (ids) pairs.push([spec.idCol, `in.(${ids.join(",")})`]);
  const deleted = await request("DELETE", `${spec.table}?${qs([...pairs, ["select", spec.idCol]])}`, { prefer: "return=representation" });
  return Array.isArray(deleted) ? deleted.length : 0;
}

const rpc = (name, args) => request("POST", `rpc/${name}`, { body: args });

// Atomic "column = column + delta" in the database (stock, points). Returns the new value, or null when the row is missing
// or the result would drop below `min`. The database function only accepts products.stock and users.points_balance/lifetime_points.
function adjust(collection, id, field, delta, min = null) {
  const spec = tables.spec(collection);
  return rpc("adjust_column", { p_table: spec.table, p_id: Number(id), p_column: tables.snake(field), p_delta: delta, p_min: min });
}

// Counters that are not a plain table id: order numbers, hosted-payment session numbers, cart line ids.
const nextId = (name) => rpc("next_id", { p_name: name });

// Used only by the development reset script (scripts/reset.js), never by request handlers.
// Children first, so foreign keys never block the delete.
const RESET_ORDER = [
  "auditLog", "webhookEvents", "stockAdjustments", "stockReservations", "idempotency", "contactMessages", "notifications",
  "missionLog", "streaks", "ledger", "userCoupons", "orders", "carts", "favorites", "paymentMethods", "sessions",
  "productImages", "products", "categories", "promoCoupons", "rewards", "branches", "paymentSessions", "users",
];
async function removeCollections(names) {
  let deleted = 0;
  for (const name of RESET_ORDER.filter((n) => names.includes(n))) {
    const spec = tables.spec(name);
    const rows = await request("DELETE", `${spec.table}?${qs([[spec.idCol, "gte.0"], ["select", spec.idCol]])}`, { prefer: "return=representation" });
    deleted += Array.isArray(rows) ? rows.length : 0;
  }
  return deleted;
}

async function collectionNames() { return Object.keys(tables.SPECS); }

async function isEmpty() {
  assertConfigured();
  for (const table of ["users", "products"]) {
    const rows = await request("GET", `${table}?${qs([["select", "id"], ["limit", 1]])}`);
    if (rows.length) return false;
  }
  return true;
}

// Startup check: the tables answer and the database functions exist (adjusting by 0 on a row that does not exist changes nothing).
async function verify() {
  const empty = await isEmpty();
  await adjust("products", 0, "stock", 0);
  return { empty };
}

async function ping() {
  try {
    assertConfigured();
    await isEmpty();
    return { database: "supabase", reachable: true };
  } catch (err) {
    return { database: "supabase", reachable: false, error: err.cause || err.message };
  }
}

module.exports = { select, insert, update, remove, adjust, removeCollections, collectionNames, rpc, nextId, isEmpty, verify, ping, assertConfigured };
