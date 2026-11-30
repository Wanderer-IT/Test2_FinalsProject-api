// A small PostgREST + Postgres imitation used by the tests (no real Supabase needed).
// It knows the real tables: columns (and which are required / have defaults), identity ids, unique indexes,
// foreign keys (with ON DELETE CASCADE / SET NULL), resource embedding, upserts and the two database functions.
// Unknown columns, missing required values, duplicate keys and dangling references fail the way the real database does,
// so a wrong column mapping in db/tables.js shows up in the tests instead of in production.
const http = require("http");
const tables = require("../../db/tables");

const KEY = "test-service-role-key";

const R = Symbol("required");
const NOW = Symbol("now");
const N = null;

// column -> default. R = NOT NULL without default, N = nullable, NOW = now(), anything else = the literal default.
const DEFS = {
  audit_log: { pk: "id", cols: { entity: R, entity_id: N, action: R, from_value: N, to_value: N, actor_type: N, actor_id: N, detail: N, at: NOW } },
  branches: { cols: { name: R, address: R, city: N, phone: N, open_time: "07:00", close_time: "21:00", accepts_delivery: true, slot_capacity: 5 } },
  cart_items: { cols: { cart_id: R, product_id: R, quantity: R, options: {}, note: "" } },
  carts: { cols: { user_id: R, coupon_code: N, updated_at: NOW }, unique: [["user_id"]] },
  categories: { cols: { key: R, label: R, created_at: NOW }, unique: [["key"]] },
  contact_messages: { cols: { user_id: N, order_id: N, name: R, email: R, message: R, channel: "email", status: "open", created_at: NOW } },
  favorites: { cols: { user_id: R, product_id: R, created_at: NOW }, unique: [["user_id", "product_id"]] },
  idempotency_keys: { cols: { user_id: R, key: R, fingerprint: R, response: R, created_at: NOW }, unique: [["user_id", "key"]] },
  mission_log: { cols: { user_id: R, mission_key: R, week: R, order_id: N, created_at: NOW }, unique: [["user_id", "mission_key", "week"]] },
  notifications: { cols: { user_id: R, type: R, title: R, body: "", data: {}, is_read: false, created_at: NOW } },
  order_items: { cols: { order_id: R, product_id: N, name: R, category: N, image_url: N, plant_based: false, quantity: R, unit_price: R, line_total: R, options: {}, option_labels: [], note: N } },
  order_status_history: { cols: { order_id: R, status: R, at: NOW, actor_type: "system", actor_id: N } },
  orders: {
    cols: {
      order_number: R, user_id: R, branch_id: N, branch_name: N, status: R, fulfillment: R, pickup_time: N, pickup_slot: N, delivery_address: N, note: N,
      subtotal: R, discount: 0, delivery_fee: 0, total: R, currency: "PHP", coupon_code: N, coupon_kind: N, coupon_ref_id: N, coupon_title: N,
      payment_method: R, payment_status: R, payment_provider: N, payment_session_id: N, payment_checkout_url: N, payment_attempts: N, payment_failed_at: N,
      payment_previous_sessions: N, payment_flag: N, points_earned: 0, estimated_minutes: N, created_at: NOW, updated_at: NOW,
    },
    unique: [["order_number"], ["payment_session_id"]],
  },
  payment_methods: { cols: { user_id: R, type: R, provider: R, last4: N, label: R, created_at: NOW } },
  payment_sessions: { cols: { session_id: R, amount: R, currency: "PHP", reference: R, status: "active", created_at: NOW }, unique: [["session_id"]] },
  points_ledger: { cols: { user_id: R, order_id: N, type: R, points: R, balance_after: R, description: N, created_at: NOW } },
  product_images: { pk: "product_id", identity: false, cols: { product_id: R, content_type: R, data: R, updated_at: NOW } },
  products: { cols: { name: R, description: "", category: R, price: R, stock: 0, available: true, is_best_seller: false, plant_based: false, tags: [], image_url: "", option_groups: [], created_at: NOW, updated_at: NOW, deleted_at: N } },
  promo_coupon_uses: { cols: { coupon_id: R, user_id: R, used_at: NOW } },
  promo_coupons: { cols: { code: R, title: R, type: R, value: R, min_spend: 0, expires_at: R, usage_limit: N, per_customer_limit: 1, active: true, created_at: NOW }, unique: [["code"]] },
  rewards: { cols: { title: R, type: "fixed", value: 0, points_cost: R, min_spend: 0, perk: N, category: N } },
  sessions: { cols: { user_id: R, token_hash: R, created_at: NOW, expires_at: R }, unique: [["token_hash"]] },
  stock_adjustments: { cols: { product_id: N, product_name: N, previous_stock: R, new_stock: R, delta: R, reason: N, actor_type: N, actor_id: N, at: NOW } },
  stock_reservations: { cols: { order_id: R, product_id: R, quantity: R, status: R, expires_at: N, released_at: N, release_reason: N, created_at: NOW } },
  streaks: { cols: { user_id: R, count: 0, last_date: N }, unique: [["user_id"]] },
  user_coupons: { cols: { user_id: R, reward_id: N, code: R, title: R, type: R, value: R, min_spend: 0, perk: N, status: "active", used_order_id: N, expires_at: R, created_at: NOW }, unique: [["code"]] },
  users: { cols: { full_name: R, email: R, phone: R, password_hash: R, role: "customer", address: N, avatar_url: N, points_balance: 0, lifetime_points: 0, created_at: NOW, updated_at: NOW }, unique: [["email"], ["phone"]] },
  webhook_events: { cols: { event_id: R, provider: R, type: N, session_id: N, reference: N, status: R, deliveries: 1, received_at: NOW, last_delivered_at: N, order_id: N, processed_at: N, error: N }, unique: [["event_id"]] },
};

// [table, column, referenced table, referenced column, on delete]
const FKS = [
  ["cart_items", "cart_id", "carts", "id", "cascade"], ["cart_items", "product_id", "products", "id", "cascade"],
  ["carts", "user_id", "users", "id", "cascade"],
  ["contact_messages", "user_id", "users", "id", "setnull"], ["contact_messages", "order_id", "orders", "id", "setnull"],
  ["favorites", "user_id", "users", "id", "cascade"], ["favorites", "product_id", "products", "id", "cascade"],
  ["idempotency_keys", "user_id", "users", "id", "cascade"],
  ["mission_log", "user_id", "users", "id", "cascade"], ["mission_log", "order_id", "orders", "id", "setnull"],
  ["notifications", "user_id", "users", "id", "cascade"],
  ["order_items", "order_id", "orders", "id", "cascade"], ["order_items", "product_id", "products", "id", "setnull"],
  ["order_status_history", "order_id", "orders", "id", "cascade"],
  ["orders", "user_id", "users", "id", "restrict"], ["orders", "branch_id", "branches", "id", "setnull"],
  ["payment_methods", "user_id", "users", "id", "cascade"],
  ["points_ledger", "user_id", "users", "id", "cascade"], ["points_ledger", "order_id", "orders", "id", "setnull"],
  ["product_images", "product_id", "products", "id", "cascade"],
  ["products", "category", "categories", "key", "restrict"],
  ["promo_coupon_uses", "coupon_id", "promo_coupons", "id", "cascade"], ["promo_coupon_uses", "user_id", "users", "id", "cascade"],
  ["sessions", "user_id", "users", "id", "cascade"],
  ["stock_adjustments", "product_id", "products", "id", "setnull"],
  ["stock_reservations", "order_id", "orders", "id", "cascade"], ["stock_reservations", "product_id", "products", "id", "cascade"],
  ["streaks", "user_id", "users", "id", "cascade"],
  ["user_coupons", "user_id", "users", "id", "cascade"], ["user_coupons", "reward_id", "rewards", "id", "setnull"], ["user_coupons", "used_order_id", "orders", "id", "setnull"],
  ["webhook_events", "order_id", "orders", "id", "setnull"],
];

// CHECK constraints are read from supabase/schema.sql itself, so the fake can never drift from the real schema:
// `col in ('a','b')` lists, `col >= n` / `col > n` bounds, and `col = upper(col)`.
function parseChecks() {
  const sql = require("fs").readFileSync(require("path").join(__dirname, "../../supabase/schema.sql"), "utf8");
  const checks = {};
  for (const block of sql.split(/create table if not exists public\./).slice(1)) {
    const table = block.slice(0, block.indexOf(" ")).trim();
    const list = (checks[table] = []);
    for (const m of block.matchAll(/check \((\w+) in \(([^)]*)\)\)/g)) list.push({ col: m[1], test: (v) => m[2].split(",").map((x) => x.trim().replace(/^'|'$/g, "")).includes(v), text: `${m[1]} in (${m[2]})` });
    for (const m of block.matchAll(/check \((\w+) (>=|>) (\d+)\)/g)) list.push({ col: m[1], test: (v) => (m[2] === ">=" ? v >= Number(m[3]) : v > Number(m[3])), text: `${m[1]} ${m[2]} ${m[3]}` });
    for (const m of block.matchAll(/check \((\w+) = upper\(\1\)\)/g)) list.push({ col: m[1], test: (v) => v === String(v).toUpperCase(), text: `${m[1]} = upper(${m[1]})` });
  }
  return checks;
}
const CHECKS = parseChecks();

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

class PgError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// Splits "a,b(c,d),e" on the commas that are not inside parentheses.
function splitTop(text) {
  const parts = [];
  let depth = 0, current = "";
  for (const ch of text) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) { parts.push(current); current = ""; } else current += ch;
  }
  if (current) parts.push(current);
  return parts;
}

function start() {
  const data = new Map(Object.keys(DEFS).map((t) => [t, new Map()]));
  const sequences = new Map(Object.keys(DEFS).map((t) => [t, 0]));
  // order numbers (BG-8922 ...) and hosted-payment session numbers are their own database sequences
  const counters = new Map([["orderNumber", 8921], ["gatewaySession", 1000]]);
  const fake = { url: null, key: KEY, counters, requests: 0, failNext: 0, missingTable: false, delayMs: 0, close: null };

  const def = (table) => {
    const d = DEFS[table];
    if (!d) throw new PgError(404, "42P01", `relation "public.${table}" does not exist`);
    return d;
  };
  const pkOf = (table) => def(table).pk || "id";
  const rowsOf = (table) => data.get(table);

  function assertColumn(table, col) {
    if (col !== pkOf(table) && !(col in def(table).cols)) throw new PgError(400, "42703", `column ${table}.${col} does not exist`);
  }

  // ---- filtering --------------------------------------------------------------------------------------------------
  const isNumeric = (v) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v)));
  function compare(a, b) {
    if (typeof a === "number" || (isNumeric(a) && isNumeric(b))) return Number(a) - Number(b);
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  }
  function test(value, raw) {
    const m = raw.match(/^(not\.)?(eq|neq|gt|gte|lt|lte|in|is)\.(.*)$/s);
    if (!m) throw new PgError(400, "PGRST100", `unsupported filter ${raw}`);
    const [, negate, op, operand] = m;
    let result;
    if (op === "is") result = operand === "null" ? value === null || value === undefined : String(value) === operand;
    else if (op === "in") result = operand.replace(/^\(|\)$/g, "").split(",").some((x) => value !== null && value !== undefined && String(value) === x);
    else if (value === null || value === undefined) result = false;
    else if (op === "eq") result = String(value) === operand;
    else if (op === "neq") result = String(value) !== operand;
    else if (op === "gt") result = compare(value, operand) > 0;
    else if (op === "gte") result = compare(value, operand) >= 0;
    else if (op === "lt") result = compare(value, operand) < 0;
    else result = compare(value, operand) <= 0;
    return negate ? !result : result;
  }
  function filtered(table, params) {
    const filters = params.filter(([k]) => !RESERVED.has(k));
    filters.forEach(([k]) => assertColumn(table, k));
    return [...rowsOf(table).values()].filter((row) => filters.every(([k, raw]) => test(row[k], raw)));
  }

  // ---- reading (select list, embeds, order, paging) ---------------------------------------------------------------
  function embedFk(child, parent) {
    const fk = FKS.find((f) => f[0] === child && f[2] === parent);
    if (!fk) throw new PgError(400, "PGRST200", `no relationship between ${parent} and ${child}`);
    return fk;
  }
  function project(table, row, selectText) {
    const items = splitTop(selectText || "*");
    const out = {};
    for (const item of items) {
      const embed = item.match(/^([a-z_]+)\((.*)\)$/);
      if (embed) {
        const [, child, inner] = embed;
        const fk = embedFk(child, table);
        out[child] = [...rowsOf(child).values()].filter((c) => c[fk[1]] === row[fk[3]]).map((c) => project(child, c, inner));
      } else if (item === "*") Object.assign(out, structuredClone(row));
      else { assertColumn(table, item); out[item] = structuredClone(row[item]); }
    }
    return out;
  }
  function sortRows(rows, orderText) {
    if (!orderText) return rows;
    const keys = orderText.split(",").map((k) => { const [col, dir] = k.split("."); return [col, dir === "desc" ? -1 : 1]; });
    return [...rows].sort((a, b) => { for (const [col, dir] of keys) { const c = compare(a[col] ?? "", b[col] ?? ""); if (c) return c * dir; } return 0; });
  }

  // ---- writing ----------------------------------------------------------------------------------------------------
  function build(table, input, existing) {
    const d = def(table);
    const row = existing ? { ...existing } : {};
    for (const [k, v] of Object.entries(input)) {
      assertColumn(table, k);
      row[k] = v === undefined ? null : structuredClone(v);
    }
    if (!existing) {
      for (const [col, dflt] of Object.entries(d.cols)) {
        if (row[col] !== undefined) continue;
        if (dflt === R) throw new PgError(400, "23502", `null value in column "${col}" of relation "${table}" violates not-null constraint`);
        row[col] = dflt === NOW ? new Date().toISOString() : dflt === null ? null : structuredClone(dflt);
      }
      const pk = pkOf(table);
      if (row[pk] === undefined || row[pk] === null) {
        if (d.identity === false) throw new PgError(400, "23502", `null value in column "${pk}" violates not-null constraint`);
        sequences.set(table, sequences.get(table) + 1);
        row[pk] = sequences.get(table);
      }
    } else {
      for (const [col, dflt] of Object.entries(d.cols)) if (dflt === R && (row[col] === null || row[col] === undefined)) throw new PgError(400, "23502", `null value in column "${col}" of relation "${table}" violates not-null constraint`);
    }
    return row;
  }
  function checkConstraints(table, row) {
    for (const c of CHECKS[table] || []) {
      if (row[c.col] === null || row[c.col] === undefined) continue; // CHECK passes on NULL, like Postgres
      if (!c.test(row[c.col])) throw new PgError(400, "23514", `new row for relation "${table}" violates check constraint (${c.text})`);
    }
  }
  function checkUnique(table, row, ignorePk) {
    const pk = pkOf(table);
    if (ignorePk === undefined && rowsOf(table).has(row[pk])) throw new PgError(409, "23505", `duplicate key value violates unique constraint "${table}_pkey"`);
    for (const cols of def(table).unique || []) {
      if (cols.some((c) => row[c] === null || row[c] === undefined)) continue; // NULLs never collide
      for (const other of rowsOf(table).values()) {
        if (other[pk] === ignorePk) continue;
        if (cols.every((c) => other[c] === row[c])) throw new PgError(409, "23505", `duplicate key value violates unique constraint "${table}_${cols.join("_")}_key"`);
      }
    }
  }
  function checkReferences(table, row) {
    for (const [t, col, ref, refCol] of FKS) {
      if (t !== table || row[col] === null || row[col] === undefined) continue;
      if (![...rowsOf(ref).values()].some((r) => r[refCol] === row[col])) throw new PgError(409, "23503", `insert or update on table "${table}" violates foreign key constraint on "${col}"`);
    }
  }
  function removeRow(table, row) {
    const pk = pkOf(table);
    for (const [child, col, parent, parentCol, action] of FKS) {
      if (parent !== table) continue;
      const children = [...rowsOf(child).values()].filter((c) => c[col] === row[parentCol]);
      if (!children.length) continue;
      if (action === "restrict") throw new PgError(409, "23503", `update or delete on table "${table}" violates foreign key constraint on "${child}"`);
    }
    for (const [child, col, parent, parentCol, action] of FKS) {
      if (parent !== table) continue;
      for (const c of [...rowsOf(child).values()].filter((x) => x[col] === row[parentCol])) {
        if (action === "cascade") removeRow(child, c);
        else if (action === "setnull") c[col] = null;
      }
    }
    rowsOf(table).delete(row[pk]);
  }

  // ---- database functions -----------------------------------------------------------------------------------------
  const rpcs = {
    next_id({ p_name }) {
      if (p_name === "cartItem") { sequences.set("cart_items", sequences.get("cart_items") + 1); return sequences.get("cart_items"); }
      if (!counters.has(p_name)) throw new PgError(400, "22023", `next_id: unknown counter ${p_name}`);
      const next = counters.get(p_name);
      counters.set(p_name, next + 1);
      return next;
    },
    adjust_column({ p_table, p_id, p_column, p_delta, p_min = null }) {
      if (!["products.stock", "users.points_balance", "users.lifetime_points"].includes(`${p_table}.${p_column}`)) {
        throw new PgError(400, "22023", `adjust_column: ${p_table}.${p_column} cannot be adjusted`);
      }
      const row = rowsOf(p_table).get(Number(p_id));
      if (!row) return null;
      const next = Number(row[p_column]) + Number(p_delta);
      if (p_min !== null && next < p_min) return null;
      row[p_column] = next;
      return next;
    },
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      fake.requests += 1;
      const send = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
      if (fake.delayMs) await new Promise((r) => setTimeout(r, fake.delayMs));
      if (req.headers.apikey !== KEY || req.headers.authorization !== `Bearer ${KEY}`) return send(401, { message: "Invalid API key" });
      if (fake.failNext > 0) { fake.failNext -= 1; return send(500, { message: "boom" }); }
      const url = new URL(req.url, "http://x");
      const params = [...url.searchParams.entries()];
      const param = (name) => url.searchParams.get(name);
      const wantsRows = /return=representation/.test(req.headers.prefer || "");
      try {
        if (fake.missingTable) throw new PgError(404, "42P01", "relation does not exist");
        const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
        if (rpc) {
          if (!rpcs[rpc[1]]) throw new PgError(404, "PGRST202", "function not found");
          const result = rpcs[rpc[1]](raw ? JSON.parse(raw) : {});
          return send(200, result === undefined ? null : result);
        }
        const match = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
        if (!match) throw new PgError(404, "PGRST125", "invalid path");
        const table = match[1];
        def(table);

        if (req.method === "GET") {
          let rows = sortRows(filtered(table, params), param("order"));
          const offset = Number(param("offset") || 0), limit = param("limit") === null ? rows.length : Number(param("limit"));
          rows = rows.slice(offset, offset + limit);
          return send(200, rows.map((r) => project(table, r, param("select"))));
        }

        if (req.method === "POST") {
          const body = JSON.parse(raw);
          const inputs = Array.isArray(body) ? body : [body];
          const upsert = /resolution=merge-duplicates/.test(req.headers.prefer || "");
          const conflictCols = (param("on_conflict") || pkOf(table)).split(",");
          // all-or-nothing, like one SQL statement: work on a copy and swap it in only when every row is valid
          const backup = new Map(rowsOf(table));
          const seqBackup = sequences.get(table);
          const saved = [];
          try {
            for (const input of inputs) {
              const existing = upsert && conflictCols.every((c) => input[c] !== undefined)
                ? [...rowsOf(table).values()].find((r) => conflictCols.every((c) => r[c] === input[c])) : undefined;
              if (existing) {
                const row = build(table, input, existing);
                checkConstraints(table, row);
                checkUnique(table, row, existing[pkOf(table)]);
                checkReferences(table, row);
                rowsOf(table).set(row[pkOf(table)], row);
                saved.push(row);
              } else {
                const row = build(table, input);
                checkConstraints(table, row);
                checkUnique(table, row);
                checkReferences(table, row);
                rowsOf(table).set(row[pkOf(table)], row);
                saved.push(row);
              }
            }
          } catch (err) {
            data.set(table, backup);
            sequences.set(table, seqBackup);
            throw err;
          }
          return wantsRows ? send(201, saved.map((r) => project(table, r, param("select")))) : send(201);
        }

        if (req.method === "PATCH") {
          if (!params.some(([k]) => !RESERVED.has(k))) throw new PgError(400, "21000", "UPDATE requires a filter");
          const changes = JSON.parse(raw);
          const targets = filtered(table, params);
          const updated = [];
          for (const target of targets) {
            const row = build(table, changes, target);
            checkConstraints(table, row);
            checkUnique(table, row, target[pkOf(table)]);
            checkReferences(table, row);
            rowsOf(table).set(row[pkOf(table)], row);
            updated.push(row);
          }
          return wantsRows ? send(200, updated.map((r) => project(table, r, param("select")))) : send(204);
        }

        if (req.method === "DELETE") {
          if (!params.some(([k]) => !RESERVED.has(k))) throw new PgError(400, "21000", "DELETE requires a filter");
          const gone = filtered(table, params);
          const copy = gone.map((r) => project(table, r, param("select")));
          gone.forEach((r) => removeRow(table, r));
          return wantsRows ? send(200, copy) : send(204);
        }
        send(405, {});
      } catch (err) {
        if (err instanceof PgError) return send(err.status, { code: err.code, message: err.message });
        send(500, { message: err.message });
      }
    });
  });

  return new Promise((resolve) => server.listen(0, () => {
    fake.url = `http://localhost:${server.address().port}`;
    fake.close = () => new Promise((r) => server.close(r));

    // ---- helpers for assertions in the tests (camelCase collection names, like the repositories) ----
    const tableOf = (collection) => tables.spec(collection).table;
    fake.tableNames = () => [...data.keys()];
    fake.table = (name) => rowsOf(name);
    fake.totalRows = () => [...data.values()].reduce((n, m) => n + m.size, 0);
    fake.count = (collection) => rowsOf(tableOf(collection)).size;
    // the stored row, exactly as in the table (snake_case columns)
    fake.row = (collection, id) => rowsOf(tableOf(collection)).get(Number(id));
    // all stored records of a collection, shaped like the application's documents
    fake.all = (collection) => {
      const spec = tables.spec(collection);
      return [...rowsOf(spec.table).values()].map((r) => tables.fromRow(collection, project(spec.table, r, spec.embed ? `*,${spec.embed}` : "*")));
    };
    fake.doc = (collection, id) => fake.all(collection).find((d) => d.id === Number(id));
    // edit columns directly, like someone using the Supabase table editor
    fake.edit = (collection, id, columns) => { Object.assign(fake.row(collection, id), columns); };
    // insert straight into a table (bulk test data)
    fake.seedRows = (table, rows) => { for (const input of rows) { const row = build(table, input); checkConstraints(table, row); rowsOf(table).set(row[pkOf(table)], row); } };
    resolve(fake);
  }));
}

module.exports = { start, KEY };
