# HookPulse

A full-stack **Webhook Inspector, HMAC-SHA256 Verifier, and Event Replay Console** built with **React 19**, **TypeScript**, **Netlify Functions**, and **Netlify Blobs** (with a pluggable `WebhookStore` adapter and reference PostgreSQL schema).

**Live App:** [https://hookpulse.netlify.app](https://hookpulse.netlify.app)

## How It Works

```mermaid
flowchart LR
    subgraph Senders["1. Webhook Senders"]
        A["External Service (Stripe, Directus, GitHub)"]
        B["Postman / cURL"]
        C["Built-in 1-Click Simulator"]
    end

    subgraph Ingest["2. Ingest & Security Checks"]
        D["POST /hooks/:slug"]
        E["HMAC-SHA256 Verify (timingSafeEqual + 5m window)"]
        F["Idempotency Check (Deduplicate retries)"]
    end

    subgraph Storage["3. Persistence & Live UI"]
        G["Netlify Blobs (Strong Consistency)"]
        H["React 19 Console (Live Poll, Headers, JSON)"]
    end

    subgraph Replay["4. SSRF-Guarded Replay"]
        I["POST /api/events/:id/replay"]
        J["SSRF Validator (Blocks localhost, LAN, 169.254.169.254)"]
        K["Target Server / Echo Sink (Logs HTTP status & ms)"]
    end

    A & B & C --> D
    D --> E --> F --> G
    G <--> H
    H -->|"Click Replay"| I --> J -->|"Public HTTPS / Echo Sink"| K
    K -->|"Save attempt"| G
```

## Example Usage

### Option 1: Try It in the Browser (1-Click Simulator)
1. Open [https://hookpulse.netlify.app](https://hookpulse.netlify.app) — a fresh webhook inbox (`/hooks/ep_...`) and signing secret (`whsec_...`) are provisioned automatically.
2. Click **Signed Payment** to send a valid HMAC-SHA256 signed webhook (`VERIFIED`).
3. Click **Tampered Signature** to see a modified payload flagged as `INVALID`.
4. Click **Duplicate Idempotency Key** twice to see the second delivery deduplicated (`200 OK`, no duplicate row).
5. Select any event and click **Replay Event** to forward it to the built-in `200 OK` / `503` Echo Sink, or click **Test SSRF Block** to see internal cloud metadata IPs (`169.254.169.254`) rejected with `400`.

### Option 2: Send a Webhook from Postman or cURL
Copy the **Ingest Endpoint URL** (or click **cURL**) from the top bar and send any `POST` request with a JSON body:

```bash
curl -X POST https://hookpulse.netlify.app/hooks/<your-slug> \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order_12345" \
  -d '{"event":"course.published","courseId":"icite-402"}'
```

The request appears in the live Event Stream within seconds with its headers, raw payload, and signature status.

## Features

- **Instant Webhook Inbox Provisioning:** Generates unique `/hooks/:slug` endpoints with dedicated `whsec_...` HMAC-SHA256 signing secrets and ready-to-paste `cURL` commands.
- **Constant-Time HMAC-SHA256 Verification:** Verifies Stripe-style timestamped signatures (`t=<unix>,v1=<hex>`) using Node's `crypto.timingSafeEqual` with a 5-minute anti-replay skew window.
- **Atomic Idempotency Deduplication:** Deduplicates retried deliveries via `Idempotency-Key` (`200 OK`, `deduplicated: true`) using atomic `onlyIfNew` writes in Netlify Blobs (and a partial unique index in `db/schema.sql`).
- **SSRF-Protected Event Replay:** Forwards captured payloads to public HTTPS targets or the built-in `/api/echo-sink` receiver (`200 OK` / `503` chaos mode), while blocking loopback, RFC1918 private networks, and cloud metadata IPs (`169.254.169.254`).
- **Built-in 1-Click Test Simulator:** Fire signed payments, tampered signatures, and duplicate idempotency keys directly from the console.

## Architecture

```text
hookpulse/
├── db/schema.sql                           # Reference PostgreSQL schema & partial unique index
├── netlify/
│   └── functions/                          # Web-standard Request/Response TS handlers
│       ├── _lib/blobStore.ts               # @netlify/blobs strong-consistency adapter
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
