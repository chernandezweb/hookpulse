import { getDatabase } from '@netlify/database';
import type { Endpoint, ReplayAttempt, SignatureStatus, WebhookEvent, WebhookStore } from '../../../src/core/types';

interface EndpointRow {
  id: string;
  slug: string;
  label: string;
  signing_secret: string;
  created_at: string | Date;
}

interface EventRow {
  id: string;
  endpoint_id: string;
  method: string;
  headers: Record<string, string> | string;
  query_params: Record<string, string> | string;
  raw_body: string;
  content_type: string;
  signature_status: SignatureStatus;
  signature_reason: string | null;
  idempotency_key: string | null;
  source_ip: string | null;
  received_at: string | Date;
}

interface ReplayRow {
  id: string;
  event_id: string;
  target_url: string;
  response_status: number | null;
  duration_ms: number;
  response_snippet: string;
  error_message: string | null;
  attempted_at: string | Date;
}

const toIso = (val: string | Date): string => (val instanceof Date ? val.toISOString() : String(val));
const toObj = (val: Record<string, string> | string): Record<string, string> => {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as Record<string, string>;
    } catch {
      return {};
    }
  }
  return val ?? {};
};

function mapEndpoint(r: EndpointRow): Endpoint {
  return {
    id: r.id,
    slug: r.slug,
    label: r.label,
    signingSecret: r.signing_secret,
    createdAt: toIso(r.created_at),
  };
}

function mapEvent(r: EventRow): WebhookEvent {
  return {
    id: r.id,
    endpointId: r.endpoint_id,
    method: r.method,
    headers: toObj(r.headers),
    queryParams: toObj(r.query_params),
    rawBody: r.raw_body,
    contentType: r.content_type,
    signatureStatus: r.signature_status,
    signatureReason: r.signature_reason,
    idempotencyKey: r.idempotency_key,
    sourceIp: r.source_ip,
    receivedAt: toIso(r.received_at),
  };
}

function mapReplay(r: ReplayRow): ReplayAttempt {
  return {
    id: r.id,
    eventId: r.event_id,
    targetUrl: r.target_url,
    responseStatus: r.response_status,
    durationMs: r.duration_ms,
    responseSnippet: r.response_snippet,
    errorMessage: r.error_message,
    attemptedAt: toIso(r.attempted_at),
  };
}

let schemaReadyPromise: Promise<void> | null = null;

/**
 * Production PostgreSQL adapter backed by Netlify Database (`@netlify/database`).
 */
export class PostgresWebhookStore implements WebhookStore {
  private readonly db = getDatabase();

  private async ensureSchema(): Promise<void> {
    if (!schemaReadyPromise) {
      schemaReadyPromise = (async () => {
        await this.db.sql`
          CREATE TABLE IF NOT EXISTS endpoints (
            id TEXT PRIMARY KEY,
            slug TEXT UNIQUE NOT NULL,
            label TEXT NOT NULL DEFAULT 'Webhook Inbox',
            signing_secret TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
        await this.db.sql`
          CREATE TABLE IF NOT EXISTS webhook_events (
            id TEXT PRIMARY KEY,
            endpoint_id TEXT NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
            method TEXT NOT NULL,
            headers JSONB NOT NULL DEFAULT '{}'::jsonb,
            query_params JSONB NOT NULL DEFAULT '{}'::jsonb,
            raw_body TEXT NOT NULL DEFAULT '',
            content_type TEXT NOT NULL DEFAULT 'application/json',
            signature_status TEXT NOT NULL,
            signature_reason TEXT,
            idempotency_key TEXT,
            source_ip TEXT,
            received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
        await this.db.sql`
          CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_events_idempotency
          ON webhook_events (endpoint_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL
        `;
        await this.db.sql`
          CREATE INDEX IF NOT EXISTS idx_webhook_events_endpoint_received
          ON webhook_events (endpoint_id, received_at DESC)
        `;
        await this.db.sql`
          CREATE TABLE IF NOT EXISTS replay_attempts (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES webhook_events(id) ON DELETE CASCADE,
            target_url TEXT NOT NULL,
            response_status INTEGER,
            duration_ms INTEGER NOT NULL,
            response_snippet TEXT NOT NULL DEFAULT '',
            error_message TEXT,
            attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
        await this.db.sql`
          CREATE INDEX IF NOT EXISTS idx_replay_attempts_event_attempted
          ON replay_attempts (event_id, attempted_at DESC)
        `;
      })().catch((err) => {
        schemaReadyPromise = null;
        throw err;
      });
    }
    return schemaReadyPromise;
  }

  async createEndpoint(endpoint: Endpoint): Promise<Endpoint> {
    await this.ensureSchema();
    const rows = await this.db.sql<EndpointRow>`
      INSERT INTO endpoints (id, slug, label, signing_secret, created_at)
      VALUES (${endpoint.id}, ${endpoint.slug}, ${endpoint.label}, ${endpoint.signingSecret}, ${endpoint.createdAt})
      RETURNING *
    `;
    return mapEndpoint(rows[0]);
  }

  async findEndpointBySlug(slug: string): Promise<Endpoint | null> {
    await this.ensureSchema();
    const rows = await this.db.sql<EndpointRow>`
      SELECT * FROM endpoints WHERE slug = ${slug} LIMIT 1
    `;
    return rows[0] ? mapEndpoint(rows[0]) : null;
  }

  async saveEvent(event: WebhookEvent): Promise<{ event: WebhookEvent; deduplicated: boolean }> {
    await this.ensureSchema();

    if (event.idempotencyKey) {
      const existing = await this.db.sql<EventRow>`
        SELECT * FROM webhook_events
        WHERE endpoint_id = ${event.endpointId} AND idempotency_key = ${event.idempotencyKey}
        LIMIT 1
      `;
      if (existing[0]) {
        return { event: mapEvent(existing[0]), deduplicated: true };
      }
    }

    const headersJson = JSON.stringify(event.headers);
    const queryJson = JSON.stringify(event.queryParams);

    const rows = await this.db.sql<EventRow>`
      INSERT INTO webhook_events (
        id, endpoint_id, method, headers, query_params, raw_body,
        content_type, signature_status, signature_reason, idempotency_key,
        source_ip, received_at
      )
      VALUES (
        ${event.id}, ${event.endpointId}, ${event.method},
        ${headersJson}::jsonb, ${queryJson}::jsonb, ${event.rawBody},
        ${event.contentType}, ${event.signatureStatus}, ${event.signatureReason},
        ${event.idempotencyKey}, ${event.sourceIp}, ${event.receivedAt}
      )
      RETURNING *
    `;
    return { event: mapEvent(rows[0]), deduplicated: false };
  }

  async findEventById(eventId: string): Promise<WebhookEvent | null> {
    await this.ensureSchema();
    const rows = await this.db.sql<EventRow>`
      SELECT * FROM webhook_events WHERE id = ${eventId} LIMIT 1
    `;
    if (!rows[0]) return null;
    const replays = await this.listReplayAttempts(eventId);
    return { ...mapEvent(rows[0]), replays };
  }

  async listEventsByEndpoint(endpointId: string, limit = 50): Promise<WebhookEvent[]> {
    await this.ensureSchema();
    const rows = await this.db.sql<EventRow>`
      SELECT * FROM webhook_events
      WHERE endpoint_id = ${endpointId}
      ORDER BY received_at DESC
      LIMIT ${limit}
    `;
    const events = rows.map(mapEvent);
    if (events.length === 0) return [];

    const replayRows = await this.db.sql<ReplayRow>`
      SELECT r.* FROM replay_attempts r
      INNER JOIN webhook_events e ON e.id = r.event_id
      WHERE e.endpoint_id = ${endpointId}
      ORDER BY r.attempted_at DESC
      LIMIT 250
    `;
    const replaysByEvent = new Map<string, ReplayAttempt[]>();
    for (const r of replayRows.map(mapReplay)) {
      const list = replaysByEvent.get(r.eventId) ?? [];
      list.push(r);
      replaysByEvent.set(r.eventId, list);
    }

    return events.map((ev) => ({
      ...ev,
      replays: replaysByEvent.get(ev.id) ?? [],
    }));
  }

  async clearEventsByEndpoint(endpointId: string): Promise<number> {
    await this.ensureSchema();
    const rows = await this.db.sql<{ id: string }>`
      DELETE FROM webhook_events WHERE endpoint_id = ${endpointId} RETURNING id
    `;
    return rows.length;
  }

  async saveReplayAttempt(attempt: ReplayAttempt): Promise<ReplayAttempt> {
    await this.ensureSchema();
    const rows = await this.db.sql<ReplayRow>`
      INSERT INTO replay_attempts (
        id, event_id, target_url, response_status, duration_ms,
        response_snippet, error_message, attempted_at
      )
      VALUES (
        ${attempt.id}, ${attempt.eventId}, ${attempt.targetUrl},
        ${attempt.responseStatus}, ${attempt.durationMs},
        ${attempt.responseSnippet}, ${attempt.errorMessage}, ${attempt.attemptedAt}
      )
      RETURNING *
    `;
    return mapReplay(rows[0]);
  }

  async listReplayAttempts(eventId: string): Promise<ReplayAttempt[]> {
    await this.ensureSchema();
    const rows = await this.db.sql<ReplayRow>`
      SELECT * FROM replay_attempts
      WHERE event_id = ${eventId}
      ORDER BY attempted_at DESC
      LIMIT 30
    `;
    return rows.map(mapReplay);
  }

  async pruneOldEvents(endpointId: string, keepLatest: number): Promise<void> {
    await this.ensureSchema();
    await this.db.sql`
      DELETE FROM webhook_events
      WHERE endpoint_id = ${endpointId}
        AND id NOT IN (
          SELECT id FROM webhook_events
          WHERE endpoint_id = ${endpointId}
          ORDER BY received_at DESC
          LIMIT ${keepLatest}
        )
    `;
  }
}
