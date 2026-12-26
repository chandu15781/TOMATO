# Tomato Dispatch

A food-delivery dispatch backend and operations console with JWT role-based auth, idempotent orders, HMAC-signed payment webhooks, an async durable dispatch queue, pub/sub SSE tracking, tool-grounded AI support with delay classification, rate limiting, and OpenAPI docs.

## Run locally

Use Node.js 22.13 or newer and npm.

```sh
npm install
cp .env.example .env
npm run dev
```

On PowerShell, use `Copy-Item .env.example .env`. Open the Vite URL printed in the terminal. The API listens on port 3000.

For evaluation/production mode (no seeded demo data, eval hooks enabled, payment webhook secret configured):

```sh
DEMO_MODE=false ENABLE_EVAL_HOOKS=true PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test npm start
```

For a single built service:

```sh
npm run build
npm start
```

Open `http://127.0.0.1:3000`. Interactive OpenAPI docs are served at `/docs` and the spec at `/openapi.json`.

## API Contract

Protected endpoints require `Authorization: Bearer <JWT>` (or `?token=<JWT>` for browser `EventSource` SSE connections). Roles: `customer`, `restaurant`, `rider`, `admin`. Errors use a consistent `{ "error": { "code": "...", "message": "..." } }` envelope.

| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| GET | `/api/health` | Public | Health check |
| POST | `/api/eval/actors` | `ENABLE_EVAL_HOOKS=true` | Provision test riders, restaurants, customers + JWT tokens |
| POST | `/api/payments/webhook` | `X-Signature` HMAC | Idempotent payment webhook (`payment.succeeded` / `payment.failed`) |
| POST | `/api/orders` | `customer`, `admin` | Create order (requires `Idempotency-Key` header) |
| GET | `/api/orders` | Any (role-scoped) | List orders with `limit`, `offset`, `status`, `q` |
| GET | `/api/orders/:id` | Owner / assigned / `admin` | Read order (`id`, `status`, `total`, `payment_status`, `rider`, `eta_minutes`) |
| POST | `/api/orders/:id/status` | Role-checked | Legal transition (`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED`, cancel rules). `ACCEPTED` requires `payment_status=SUCCEEDED`. |
| GET | `/api/orders/:id/track` | Owner / assigned / `admin` | SSE stream (`snapshot` + instant pub/sub `update` events with ETA) |
| POST | `/api/riders` | `admin` | Register a rider |
| GET | `/api/riders` | `rider` (self), `admin` | List riders and live load |
| POST | `/api/riders/:id/location` | `rider` (self), `admin` | Record location ping (overwrites single row; silent >60s = offline) |
| GET | `/api/riders/:id/offers` | `rider` (self), `admin` | Returns `{ "offers": [{ "offer_id", "order_id" }] }` |
| POST | `/api/riders/:id/offers/:offerId/accept` | `rider` (self), `admin` | Atomically accept a pending offer |
| POST | `/api/support/ask` | Owner / assigned / `admin` | Tool-grounded order support (`get_order_status`, `get_order_timeline`, `classify_delay`) |
| GET | `/api/overview` | `admin` | Operations dashboard snapshot |
| GET | `/api/live` | `admin` | SSE workspace change notifications |

### Eval actor hook

`POST /api/eval/actors` (requires `ENABLE_EVAL_HOOKS=true`):

```json
{ "riders": 10, "restaurants": 2, "customers": 5, "near": { "lat": 37.774, "lng": -122.421 }, "rider_capacity": 2 }
```

Returns `{ "riders": [{ "id", "token", "capacity" }], "restaurants": [{ "id", "token" }], "customers": [{ "id", "token" }] }`.

### Payment webhook verification

`POST /api/payments/webhook` expects raw JSON signed with `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`.

- Rejects missing/forged signatures (`401 INVALID_SIGNATURE`) using `crypto.timingSafeEqual`.
- Rejects timestamps outside `WEBHOOK_TOLERANCE_SECONDS` (`401 SIGNATURE_EXPIRED`).
- Rejects amount mismatches (`400 AMOUNT_MISMATCH`).
- Deduplicates replays by event `id` in `payment_events` (`200 { "duplicate": true }`).
- Gates `PLACED -> ACCEPTED` until `payment_status === "SUCCEEDED"` (`402 PAYMENT_REQUIRED`).

## Architecture & Walkthrough Notes

- **Preventing double assignment:** Dispatch and acceptance execute inside SQLite `BEGIN IMMEDIATE` transactions. A partial unique index (`one_pending_offer` on `offers(order_id) WHERE state='PENDING'`) prevents two concurrent pending offers for the same order. Rider capacity reserves both assigned `READY`/`PICKED_UP` orders and pending unexpired offers.
- **Accepting after timeout:** `acceptOffer` checks `offer.state === 'PENDING' && offer.expires_at > now && !order.rider_id`. Late accepts return `409 OFFER_EXPIRED`. On the next worker tick, expired offers are marked `EXPIRED`, the order is re-queued, and the rider is temporarily excluded for 60s so the offer moves to the next nearest eligible rider. Repeated acceptance by the already-assigned rider is idempotent.
- **Scaling location writes & SSE:** `POST /api/riders/:id/location` overwrites a single row per rider (`O(1)` storage) indexed on `(lat, lng, last_seen)` instead of appending unbounded position history. Live tracking uses an in-process `EventEmitter` pub/sub gateway instead of per-client DB polling. For multi-instance horizontal scale, swap the SQLite store and emitter with Redis GEO + Redis Pub/Sub / PostGIS.
- **Queue fairness:** The async dispatch worker polls `dispatch_queue` outside HTTP handlers (`LIMIT 500`, ordered by fewest attempts then `due_at`), uses backoff for unassignable orders, and wakes waiting jobs immediately when a rider frees capacity via `DELIVERED` or `CANCELLED`.
- **AI support:** `POST /api/support/ask` executes real database tools (`get_order_status`, `get_order_timeline`, `classify_delay`) to answer status, payment, and delay questions without inventing states. Set `AI_API_KEY` (or `OPENAI_API_KEY`) to enable OpenAI-compatible LLM tool calling; otherwise it uses the deterministic tool-calling engine.
- **Rate limiting (bonus):** Fixed-window limiter keyed by actor ID or IP returning `X-RateLimit-*` headers and `429 RATE_LIMITED` with `Retry-After`.

## Verification

```sh
npm test
npm run build
```

To run the load simulator against an instance started with `DEMO_MODE=false ENABLE_EVAL_HOOKS=true`:

```sh
node scripts/simulate.js
```

Override defaults with `API_URL`, `PAYMENT_WEBHOOK_SECRET`, `SIM_ORDERS` (default `200`), and `SIM_RIDERS` (default `100`).

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | API and built service port |
| `DATABASE_PATH` | `./data/tomato.sqlite` | SQLite database file |
| `DEMO_MODE` | `true` | Seed local demo data and expose demo-only UI auth/pay helpers |
| `ENABLE_EVAL_HOOKS` | `false` | Enable `POST /api/eval/actors` |
| `JWT_SECRET` | dev fallback | HS256 signing secret for JWT tokens |
| `PAYMENT_WEBHOOK_SECRET` | (unset) | HMAC-SHA256 secret (set to `whsec_aiopen_r2_test` for eval) |
| `WEBHOOK_TOLERANCE_SECONDS` | `300` | Replay-protection timestamp window |
| `REQUIRE_PAYMENT_FOR_ACCEPT` | `true` | Block `PLACED -> ACCEPTED` until payment succeeds |
| `DISPATCH_RADIUS_KM` | `8` | Maximum rider search radius |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Rate limiter window |
| `RATE_LIMIT_MAX` | `6000` | Max requests per actor/IP per window |
| `AI_API_KEY` / `OPENAI_API_KEY` | (unset) | Optional OpenAI-compatible API key for LLM tool-calling support |
