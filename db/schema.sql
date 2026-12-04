-- HookPulse PostgreSQL Schema (Netlify Database)
-- Relational schema for webhook endpoints, idempotent event ingestion, and replay tracking.

CREATE TABLE IF NOT EXISTS endpoints (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL DEFAULT 'Default Inbox',
  signing_secret TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  endpoint_id TEXT NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
  method TEXT NOT NULL,
  headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  query_params JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_body TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT 'application/json',
  signature_status TEXT NOT NULL CHECK (signature_status IN ('verified', 'invalid', 'unsigned', 'expired')),
  signature_reason TEXT,
  idempotency_key TEXT,
  source_ip TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enforce atomic idempotency deduplication per endpoint when an Idempotency-Key header is provided
CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_events_idempotency
  ON webhook_events (endpoint_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Fast chronological feed retrieval per endpoint
CREATE INDEX IF NOT EXISTS idx_webhook_events_endpoint_received
  ON webhook_events (endpoint_id, received_at DESC);

CREATE TABLE IF NOT EXISTS replay_attempts (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES webhook_events(id) ON DELETE CASCADE,
  target_url TEXT NOT NULL,
  response_status INTEGER,
  duration_ms INTEGER NOT NULL,
  response_snippet TEXT NOT NULL DEFAULT '',
  error_message TEXT,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_replay_attempts_event_attempted
  ON replay_attempts (event_id, attempted_at DESC);
