# Database design (D-03)

Database: Supabase Postgres, reached only from the API with the service-role key. **Every kind of record has its own table** (28 tables), with real columns, primary keys, foreign keys, CHECK constraints and unique indexes. Lists that belong to one record live in child tables (order lines, order status history, cart lines, coupon uses) instead of JSON. The schema is `supabase/schema.sql` (safe to re-run).

The services still work with plain objects. `db/tables.js` is the single place that maps an object (`order.pricing.deliveryFee`) to its columns (`orders.delivery_fee`) and back, and `db/supabase.js` is the only code that talks to Supabase.

## ERD

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ orders : places
  users ||--o| carts : owns
  users ||--o{ favorites : saves
  users ||--o{ notifications : receives
  users ||--o{ points_ledger : earns
  users ||--o{ payment_methods : saves
  users ||--o{ user_coupons : redeems
  users ||--o| streaks : has
  users ||--o{ idempotency_keys : sends
  categories ||--o{ products : groups
  products ||--o| product_images : has
  products ||--o{ cart_items : in
  products ||--o{ favorites : liked
  products ||--o{ order_items : sold_as
  products ||--o{ stock_adjustments : audited_by
  products ||--o{ stock_reservations : reserved_in
  carts ||--o{ cart_items : contains
  orders ||--|{ order_items : contains
  orders ||--|{ order_status_history : tracked_by
  orders ||--o{ stock_reservations : holds
  orders ||--o{ webhook_events : updated_by
  orders ||--o{ points_ledger : awards
  branches ||--o{ orders : fulfils
  promo_coupons ||--o{ promo_coupon_uses : used_in
  rewards ||--o{ user_coupons : becomes
  users { bigint id PK text email UK text phone UK text role int points_balance int lifetime_points }
  sessions { bigint id PK bigint user_id FK text token_hash UK timestamptz expires_at }
  categories { bigint id PK text key UK text label }
  products { bigint id PK text name text category FK numeric price int stock bool available timestamptz deleted_at }
  orders { bigint id PK text order_number UK bigint user_id FK bigint branch_id FK text status numeric total text payment_status text payment_session_id UK }
  order_items { bigint id PK bigint order_id FK bigint product_id FK int quantity numeric unit_price numeric line_total }
  order_status_history { bigint id PK bigint order_id FK text status timestamptz at text actor_type }
  carts { bigint id PK bigint user_id UK text coupon_code }
  cart_items { bigint id PK bigint cart_id FK bigint product_id FK int quantity jsonb options }
  promo_coupons { bigint id PK text code UK text type numeric value int usage_limit }
  promo_coupon_uses { bigint id PK bigint coupon_id FK bigint user_id FK }
  stock_reservations { bigint id PK bigint order_id FK bigint product_id FK text status timestamptz expires_at }
  webhook_events { bigint id PK text event_id UK text status int deliveries bigint order_id FK }
  branches { bigint id PK text name text open_time text close_time int slot_capacity }
```

All 28 tables: `users`, `sessions`, `categories`, `branches`, `products`, `product_images`, `carts`, `cart_items`, `favorites`, `orders`, `order_items`, `order_status_history`, `payment_methods`, `payment_sessions` (mock gateway only), `rewards`, `user_coupons`, `promo_coupons`, `promo_coupon_uses`, `points_ledger`, `streaks`, `mission_log`, `notifications`, `idempotency_keys`, `contact_messages`, `stock_reservations`, `stock_adjustments`, `webhook_events`, `audit_log`.

## Constraints enforced by the database (not only by code)

| Rule | Mechanism |
|---|---|
| One account per email / phone | `UNIQUE (email)`, `UNIQUE (phone)` on `users` |
| Roles limited to customer / barista / admin | `CHECK` on `users.role` |
| Points never negative | `CHECK (points_balance >= 0)` |
| Unique order numbers | `UNIQUE (order_number)` on `orders` |
| One order per gateway session | partial unique index `orders_payment_session_uq` |
| Order status / fulfillment / payment method limited to known values | `CHECK` constraints on `orders` |
| Idempotency key unique per user | `UNIQUE (user_id, key)` on `idempotency_keys` |
| Webhook event stored once | `UNIQUE (event_id)` on `webhook_events` |
| One favourite per user and product | `UNIQUE (user_id, product_id)` |
| One cart and one streak per user | `UNIQUE (user_id)` |
| Unique coupon code (upper case) / category key | `UNIQUE (code)` + `CHECK (code = upper(code))`, `UNIQUE (key)` |
| Products must belong to a real category | `FOREIGN KEY products.category -> categories.key` |
| Deleting a user removes their cart, sessions, favourites, notifications | `ON DELETE CASCADE` |
| Deleting an order removes its lines and history | `ON DELETE CASCADE` on `order_items`, `order_status_history` |
| Deleting a product keeps old order lines | `ON DELETE SET NULL` on `order_items.product_id` |
| Stock and points never go below 0 | `adjust_column(table, id, column, delta, min)` is one conditional `UPDATE` inside Postgres (only `products.stock`, `users.points_balance`, `users.lifetime_points` are allowed) |
| Order numbers and hosted-payment session numbers never repeat | Postgres sequences `order_number_seq`, `gateway_session_seq` via `next_id(name)` |
| `users.updated_at` and `products.updated_at` stay current | trigger `touch_updated_at` |
| Row Level Security | enabled on every table with no policies, so only the service-role key can read or write |

A unique-violation (HTTP 409, SQLSTATE 23505 from PostgREST) is surfaced as `DUPLICATE_RECORD` and handled by the caller.

## Indexes
Foreign-key lookups are indexed (`orders(user_id)`, `orders(status)`, `order_items(order_id)`, `sessions(user_id)`, `notifications(user_id)`, ...), plus every unique constraint above.

## Writing an order or cart
An order is one `orders` row plus its `order_items` and `order_status_history` rows. PostgREST has no multi-table transaction, so `db/supabase.js` inserts the parent first and the children second, and deletes the parent again if the children fail, so a half-written order is never left behind. Status changes append rows to `order_status_history`; order lines are never edited after checkout.

## Moving data in
If rows are ever copied in with explicit ids, run the last block of `supabase/schema.sql` (it moves every id counter past the highest id) before the API creates new records.

## Seed and reset (T-09, L1-13)

| Command | What it does |
|---|---|
| `npm run seed` | Adds 5 categories, 20 products, 3 branches, 3 promo coupons, 7 rewards and 4 accounts (1 admin, 1 barista, 2 customers). Records are matched by natural key (email, name, code, key), so running it again adds nothing twice. The first start of an empty database seeds automatically. |
| `npm run reset -- --yes` | Deletes every collection of the **development** database and seeds again. Refuses when `NODE_ENV=production` and without `--yes`. Add `--no-seed` to only wipe. |

Test-only accounts: see README.
