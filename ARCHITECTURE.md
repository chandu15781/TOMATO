# Architecture — Tomato Dispatch

## System Diagram

```mermaid
flowchart LR
  C["Customer / Evaluator"] -->|HTTPS + JWT| API["Express API (server/index.js)"]
  R["Restaurant"] -->|HTTPS + JWT| API
  D["Rider App"] -->|POST /location every 5s| API
  P["Payment Provider"] -->|POST /payments/webhook (HMAC)| API

  API -->|BEGIN IMMEDIATE| DB[("SQLite (WAL mode)")]
  API -->|enqueue job on READY| Q["dispatch_queue table"]
  W["Async Dispatch Worker (1s interval)"] -->|claim due jobs| Q
  W -->|bounding-box + Haversine| DB
  W -->|create 30s offer| DB

  API -->|overwrite single row| DB
  API -->|emit update| BUS["In-process EventEmitter Bus"]
  W -->|emit offer/assign update| BUS
  BUS -->|instant SSE push + ETA| SSE["Realtime Gateway (/track, /live)"]
  SSE --> C

  API -->|tool calls| SUP["AI Support Service"]
  SUP -->|get_order_status / timeline / classify_delay| DB
  SUP -.->|optional OpenAI-compatible| LLM["Groq LLM (llama-3.3-70b-versatile)"]
```

## Components

| Module | Responsibility |
| --- | --- |
| `server/index.js` | Express server, raw-body capture for webhook HMAC verification, CORS, `trust proxy`, background dispatch worker loop, static SPA hosting, graceful shutdown (`db.close()`). |
| `server/routes/api.js` | Route definitions, rate limiter, JWT auth middleware, role enforcement. |
| `server/middleware/auth.js` & `server/services/auth.js` | HS256 JWT signing & verification (`crypto.timingSafeEqual`), `requireAuth`, `requireRole`, `assertSelfOrAdmin`. Supports `Authorization: Bearer` and `?token=` for `EventSource`. |
| `server/middleware/rateLimit.js` | Fixed-window rate limiter keyed by authenticated actor ID or client IP (`X-RateLimit-*` headers, `429 RATE_LIMITED`). |
| `server/models/store.js` | SQLite (`node:sqlite`, WAL mode, `busy_timeout=5000`), schema migrations, `BEGIN IMMEDIATE` transaction helper, Haversine distance, `orderView` ETA calculation, and `EventEmitter` pub/sub bus. |
| `server/models/orders.js` | Idempotent order creation (`Idempotency-Key` + payload fingerprint), strict state machine (`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED`, cancel rules), payment gate (`402`), role/ownership checks. |
| `server/models/riders.js` | Single-row rider location updates (`O(1)` storage per rider), pending offer listing, rider registration, 60s online/offline computation. |
| `server/services/dispatch.js` | Async queue worker (`LIMIT 500`, ordered by `attempts ASC, due_at ASC`), 30s offer expiry + fallback to next rider, 60s rider re-offer cooldown, atomic `acceptOffer`. |
| `server/services/payments.js` | Raw-body HMAC-SHA256 `X-Signature: t=<unix>,v1=<hex>` verification, timestamp replay window (`WEBHOOK_TOLERANCE_SECONDS`), amount check, idempotent `payment_events` dedup. |
| `server/services/support.js` | Grounded order support using real DB tool calls (`get_order_status`, `get_order_timeline`, `classify_delay`). Calls Groq (OpenAI-compatible) when `AI_API_KEY` is set; falls back deterministically so statuses are never invented. |
| `server/controllers/tracking.js` | SSE streaming gateway (`snapshot`, instant pub/sub `update`, `Last-Event-ID`, 15s heartbeat). |
| `server/controllers/eval.js` | Env-gated `POST /api/eval/actors` test hook (`ENABLE_EVAL_HOOKS=true`). |

## Data Model

```mermaid
erDiagram
  users {
    TEXT id PK
    TEXT role "customer | restaurant | rider | admin"
    TEXT name
    INTEGER created_at
  }
  riders {
    TEXT id PK
    TEXT name
    INTEGER capacity "CHECK > 0"
    REAL lat
    REAL lng
    INTEGER last_seen "offline if <= now - 60s"
    INTEGER demo
  }
  orders {
    TEXT id PK
    TEXT customer
    TEXT customer_id
    TEXT restaurant
    TEXT restaurant_id
    REAL pickup_lat
    REAL pickup_lng
    REAL drop_lat
    REAL drop_lng
    REAL total
    TEXT status "PLACED|ACCEPTED|READY|PICKED_UP|DELIVERED|CANCELLED"
    TEXT payment_status "PENDING|SUCCEEDED|FAILED"
    REAL paid_amount
    INTEGER paid_at
    TEXT rider_id FK
    TEXT idem UNIQUE
    TEXT fingerprint
    INTEGER created_at
    INTEGER updated_at
  }
  offers {
    TEXT id PK
    TEXT order_id FK
    TEXT rider_id FK
    TEXT state "PENDING|ACCEPTED|EXPIRED|CANCELLED"
    INTEGER expires_at
  }
  dispatch_queue {
    TEXT order_id PK
    INTEGER due_at
    INTEGER attempts
  }
  events {
    INTEGER seq PK
    TEXT order_id
    TEXT kind
    TEXT payload
    INTEGER created_at
  }
  payment_events {
    TEXT id PK
    TEXT order_id FK
    TEXT type
    REAL amount
    INTEGER received_at
  }

  riders ||--o{ orders : assigned_to
  orders ||--o{ offers : has
  riders ||--o{ offers : receives
  orders ||--o| dispatch_queue : queued_in
  orders ||--o{ events : logs
  orders ||--o{ payment_events : paid_by
```

Key indexes & constraints:
- `riders_position ON riders(lat, lng, last_seen)` — fast bounding-box nearest-rider search + online filter.
- `one_pending_offer ON offers(order_id) WHERE state='PENDING'` — partial unique index guaranteeing at most one live offer per order.
- `orders_rider_status ON orders(rider_id, status)` — fast capacity count checks.
- `orders(idem)` `UNIQUE` — prevents duplicate order creation on retries.
- `payment_events(id)` `PRIMARY KEY` — prevents duplicate processing of replayed webhook event IDs.

## Key Flows & Guarantees

### Double-Assignment Prevention
1. Both `dispatchTick()` and `acceptOffer()` run inside SQLite `BEGIN IMMEDIATE` write transactions.
2. `one_pending_offer` prevents two concurrent pending offers for the same order at the DB level.
3. Dispatch capacity checks sum **both** assigned `READY`/`PICKED_UP` orders **and** unexpired `PENDING` offers for each rider.
4. `acceptOffer()` re-verifies `offer.state === 'PENDING'`, `expires_at > now`, `order.status === 'READY'`, `!order.rider_id`, rider online (`last_seen > now - 60s`), and rider capacity before assigning.

### Late Acceptance (After 30s Timeout)
- If a rider accepts after `expires_at <= now`, `acceptOffer()` throws `409 OFFER_EXPIRED`.
- The next worker tick marks the offer `EXPIRED`, re-enqueues the order, and temporarily excludes that rider for 60s so the order moves to the next nearest eligible rider.
- Repeating acceptance by the **already-assigned** rider is idempotent (`200`).

### Location Write Scaling & Realtime Tracking
- `POST /api/riders/:id/location` overwrites a single row per rider (`O(1)` storage) instead of inserting unbounded GPS history rows into `events`.
- Updates are pushed to SSE subscribers via an in-process `EventEmitter` bus instead of polling SQLite per open connection.

## Trade-Offs & Next Steps

| Decision | Benefit | Trade-off | Production Scale-Up Path |
| --- | --- | --- | --- |
| SQLite (`node:sqlite`, WAL) | Zero external infra, single deployable, strict serializable `BEGIN IMMEDIATE` locking. | Single writer / single replica; ephemeral disk on free-tier hosting. | Move orders/offers/payments to Postgres + PostGIS (row locks + `SKIP LOCKED`). |
| Bounding-box + Haversine in SQLite | Fast indexed lookups for 100s–1,000s of riders with no extra service. | Full-city multi-node queries don't share memory across replicas. | Use **Redis GEO** (`GEOADD` / `GEOSEARCH`) with per-rider TTL keys for 60s offline expiry. |
| In-process `EventEmitter` SSE | Zero DB polling per client; sub-millisecond fan-out on one node. | Connections don't span multiple server instances. | Replace bus with **Redis Pub/Sub** (or NATS/Kafka) behind a sticky/stateless gateway. |
| Fixed-window in-memory rate limiter | Simple, fast, zero dependencies. | Resets on restart; per-process counter. | Back with Redis sliding-window/token-bucket counters. |
| Straight-line ETA (18 km/h + stage buffer) | Deterministic, instant, zero paid map-API dependency. | Ignores real road geometry and live traffic. | Integrate OSRM / Google Directions / Mapbox Matrix with caching. |
| Optional LLM + deterministic tool fallback | Never invents an order status even if the LLM API is down or unconfigured. | Deterministic fallback phrases are templated. | Expand intent handling, eval prompts, and add structured ops dashboards. |
