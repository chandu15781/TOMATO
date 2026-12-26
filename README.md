# Tomato Dispatch

A food-delivery dispatch backend and operations console with JWT role-based auth, idempotent orders, HMAC-signed payment webhooks, an async durable dispatch queue, pub/sub SSE tracking, tool-grounded AI support with delay classification, rate limiting, and OpenAPI docs.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the system diagram, data model, concurrency design, and trade-offs.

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

## Live Deployment & Test Logins

- **Live Base URL:** `https://tomato-11gl.onrender.com` (`DEMO_MODE=false`, `ENABLE_EVAL_HOOKS=true`)
- **OpenAPI / Swagger UI:** `https://tomato-11gl.onrender.com/docs`
- **Health Check:** `https://tomato-11gl.onrender.com/api/health`

There are no hardcoded passwords. Generate valid JWT tokens for testing via:

1. **Automated evaluation / API testing (`DEMO_MODE=false`, `ENABLE_EVAL_HOOKS=true`):**
   ```sh
   curl -X POST https://tomato-11gl.onrender.com/api/eval/actors \
     -H "Content-Type: application/json" \
     -d '{"riders":2,"restaurants":1,"customers":2,"near":{"lat":37.774,"lng":-122.421},"rider_capacity":2}'
   ```
   Returns `{ "riders": [{ "id", "token", "capacity" }], "restaurants": [{ "id", "token" }], "customers": [{ "id", "token" }] }`.
2. **Local UI demo (`DEMO_MODE=true` only):**
   Set `DEMO_MODE=true` in `.env` — the frontend automatically calls `POST /api/auth/demo-token` (disabled when `DEMO_MODE=false`) to obtain a local `admin` JWT and seeds Indian demo riders, restaurants, and orders.

## Feature Status

| Requirement | Status | Notes |
| --- | --- | --- |
| M1 Auth, roles, validation, errors | Done | HS256 JWT (`customer`, `restaurant`, `rider`, `admin`), ownership checks, consistent `{ error: { code, message } }`. |
| M2 Order state machine & idempotency | Done | `PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED` + cancel rules; `Idempotency-Key` header (`201` / `200` / `409`). |
| M3 Rider locations & offline detection | Done | Single-row overwrite per rider (`O(1)`), indexed `(lat, lng, last_seen)`, 60s offline cutoff. |
| M4 Async dispatch under concurrency | Done | Queue worker outside HTTP (`setInterval`), 30s offer expiry + fallback, `BEGIN IMMEDIATE`, `one_pending_offer` unique index, capacity reservations. |
| M5 Live tracking (SSE) & ETA | Done | `GET /api/orders/:id/track` via in-process pub/sub `EventEmitter`, `Last-Event-ID`, `?token=` support, dynamic ETA. |
| M6 Signed payment webhook & gating | Done | `POST /api/payments/webhook` raw-body HMAC-SHA256 `X-Signature`, replay window, amount check, `payment_events` dedup, `402` gate on `ACCEPTED`. |
| M7 AI support & delay classification | Done | `POST /api/support/ask` runs DB tools (`get_order_status`, `get_order_timeline`, `classify_delay`); Groq LLM tool calling via `AI_API_KEY` with deterministic fallback. |
| G1 Concurrency integration tests | Done | `npm test` — 8 tests including 8 worker-thread accept races and 300-order/100-rider burst. |
| G2 Load simulator | Done | `scripts/simulate.js` creates 200 orders (configurable via `SIM_ORDERS`) and 100 moving riders. |
| Bonus: Rate limiting | Done | Fixed-window limiter by actor ID / IP (`X-RateLimit-*`, `429 RATE_LIMITED`). |
| Bonus: Route batching | Not started | Planned next step (riders already support `capacity > 1`). |
| Bonus: Surge-aware assignment | Not started | Planned next step. |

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
| `HOST` | `0.0.0.0` | Network interface to bind |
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
| `AI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible base URL (e.g. `https://api.groq.com/openai/v1`) |
| `AI_MODEL` | `gpt-4o-mini` | Model name (e.g. `llama-3.3-70b-versatile` on Groq) |

## AI Usage Log

- **Development assistance:** Used AI coding assistant (Antigravity) to audit the initial prototype against the problem statement, implement JWT RBAC middleware, `POST /api/eval/actors`, HMAC payment webhook verification and payment gating, pub/sub SSE tracking, queue fairness fixes, tool-grounded AI support, rate limiting, Dockerfile/deployment config, updated tests and simulator, and UI theming/demo seed localization (Indian names and restaurants).
- **Runtime AI usage:** `POST /api/support/ask` optionally calls an OpenAI-compatible LLM (configured with Groq `llama-3.3-70b-versatile`) with real database tool calls (`get_order_status`, `get_order_timeline`, `classify_delay`). When unconfigured or unavailable, it falls back to a deterministic tool-calling engine using the same database tools so it never invents an order status.
- **Verification:** All generated backend changes were validated locally with `npm test` (8/8 passing) and `npm run build`, and verified live on Render (`GET /api/health`, `/docs`, protected workspace screen).
