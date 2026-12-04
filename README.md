# HookPulse

A full-stack **Webhook Inspector, HMAC-SHA256 Verifier, and Event Replay Console** built with **React 19**, **TypeScript**, **Netlify Functions**, and **PostgreSQL (`@netlify/database`)**.

## Features

- **Instant Webhook Inbox Provisioning:** Generates unique `/hooks/:slug` endpoints with dedicated `whsec_...` HMAC-SHA256 signing secrets and ready-to-paste `cURL` commands.
- **Constant-Time HMAC-SHA256 Verification:** Verifies Stripe-style timestamped signatures (`t=<unix>,v1=<hex>`) using Node's `crypto.timingSafeEqual` with a 5-minute anti-replay skew window.
- **Database-Enforced Idempotency:** Partial unique index on `(endpoint_id, idempotency_key)` deduplicates retried deliveries (`200 OK`, `deduplicated: true`) without duplicating rows.
- **SSRF-Protected Event Replay:** Forwards captured payloads to public HTTPS targets or the built-in `/api/echo-sink` receiver (`200 OK` / `503` chaos mode), while blocking loopback, RFC1918 private networks, and cloud metadata IPs (`169.254.169.254`).
- **Built-in 1-Click Test Simulator:** Fire signed payments, tampered signatures, and duplicate idempotency keys directly from the console.

## Architecture

```text
hookpulse/
├── netlify/
│   ├── database/migrations/0001_init.sql   # PostgreSQL schema & partial unique index
│   └── functions/                          # Web-standard Request/Response TS handlers
│       ├── _lib/postgresStore.ts           # @netlify/database PostgreSQL adapter
│       ├── _lib/runtime.ts                 # Adapter wiring & error mapping
│       ├── endpoints.mts                   # POST /api/endpoints, GET /api/endpoints/:slug
│       ├── ingest.mts                      # POST/PUT/PATCH /hooks/:slug
│       ├── events.mts                      # GET/DELETE /api/endpoints/:slug/events
│       ├── replay.mts                      # POST /api/events/:id/replay
│       ├── simulate.mts                    # POST /api/endpoints/:slug/simulate
│       └── echo-sink.mts                   # POST /api/echo-sink?mode=ok|fail
└── src/
    ├── core/                               # Framework-agnostic deep domain modules
    │   ├── hmac.ts                         # Sign & timingSafeEqual verification
    │   ├── ssrf.ts                         # Outbound URL & private IP validator
    │   ├── store.ts                        # WebhookStore interface + InMemory adapter
    │   ├── service.ts                      # Core ingestion, rate-limit & replay logic
    │   └── __tests__/                      # Vitest integration & unit test suite
    └── ui/                                 # React 19 split-pane developer console
```

## Local Development & Testing

```bash
npm install
npm test        # Run Vitest unit & integration suite
npm run build   # Type-check (tsc --noEmit) & production Vite build
```
