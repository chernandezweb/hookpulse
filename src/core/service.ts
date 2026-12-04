import { randomBytes, randomUUID } from 'node:crypto';
import { signWebhookPayload, verifyWebhookSignature } from './hmac';
import { validateReplayTarget } from './ssrf';
import type { Endpoint, IngestInput, IngestResult, ReplayAttempt, WebhookEvent, WebhookStore } from './types';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface WebhookServiceOptions {
  maxEventsPerEndpoint?: number;
  rateLimitPerMinute?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const MAX_BODY_BYTES = 256 * 1024; // 256 KB guard

function normalizeHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase();
    // Redact platform-internal proxy secrets if present
    if (lower === 'authorization' || lower === 'cookie') {
      out[lower] = '[REDACTED]';
    } else {
      out[lower] = v;
    }
  }
  return out;
}

export class WebhookService {
  private readonly maxEventsPerEndpoint: number;
  private readonly rateLimitPerMinute: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly rateBuckets = new Map<string, number[]>();

  constructor(
    private readonly store: WebhookStore,
    options: WebhookServiceOptions = {},
  ) {
    this.maxEventsPerEndpoint = options.maxEventsPerEndpoint ?? 100;
    this.rateLimitPerMinute = options.rateLimitPerMinute ?? 30;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => Date.now());
  }

  private assertRateLimit(bucketKey: string): void {
    const nowMs = this.now();
    const windowStart = nowMs - 60_000;
    const recent = (this.rateBuckets.get(bucketKey) ?? []).filter((ts) => ts > windowStart);
    if (recent.length >= this.rateLimitPerMinute) {
      throw new HttpError(429, `Rate limit exceeded (${this.rateLimitPerMinute} requests/min)`);
    }
    recent.push(nowMs);
    this.rateBuckets.set(bucketKey, recent);
  }

  async createEndpoint(label = 'Webhook Inbox'): Promise<Endpoint> {
    const slug = `ep_${randomBytes(5).toString('hex')}`;
    const signingSecret = `whsec_${randomBytes(18).toString('hex')}`;
    const endpoint: Endpoint = {
      id: randomUUID(),
      slug,
      label: label.trim().slice(0, 60) || 'Webhook Inbox',
      signingSecret,
      createdAt: new Date(this.now()).toISOString(),
    };
    return this.store.createEndpoint(endpoint);
  }

  async getEndpoint(slug: string): Promise<Endpoint> {
    const endpoint = await this.store.findEndpointBySlug(slug);
    if (!endpoint) {
      throw new HttpError(404, `Endpoint "${slug}" not found`);
    }
    return endpoint;
  }

  async ingestWebhook(input: IngestInput): Promise<IngestResult> {
    const bucketKey = `${input.slug}:${input.sourceIp || 'anon'}`;
    this.assertRateLimit(bucketKey);

    if (Buffer.byteLength(input.rawBody, 'utf8') > MAX_BODY_BYTES) {
      throw new HttpError(413, 'Payload exceeds 256 KB limit');
    }

    const endpoint = await this.getEndpoint(input.slug);
    const headers = normalizeHeaders(input.headers);
    const signatureHeader = headers['x-hookpulse-signature'] ?? headers['stripe-signature'];
    const verification = verifyWebhookSignature(
      input.rawBody,
      endpoint.signingSecret,
      signatureHeader,
      Math.floor(this.now() / 1000),
    );

    const idempotencyKey = (headers['idempotency-key'] ?? headers['x-idempotency-key'] ?? '').trim() || null;

    const event: WebhookEvent = {
      id: randomUUID(),
      endpointId: endpoint.id,
      method: input.method.toUpperCase(),
      headers,
      queryParams: input.queryParams,
      rawBody: input.rawBody,
      contentType: headers['content-type'] || 'application/json',
      signatureStatus: verification.status,
      signatureReason: verification.reason,
      idempotencyKey,
      sourceIp: input.sourceIp ?? null,
      receivedAt: new Date(this.now()).toISOString(),
    };

    const saved = await this.store.saveEvent(event);
    if (!saved.deduplicated) {
      await this.store.pruneOldEvents(endpoint.id, this.maxEventsPerEndpoint);
    }
    return saved;
  }

  async listEvents(slug: string, limit = 50): Promise<WebhookEvent[]> {
    const endpoint = await this.getEndpoint(slug);
    return this.store.listEventsByEndpoint(endpoint.id, Math.min(Math.max(limit, 1), 100));
  }

  async clearEvents(slug: string): Promise<{ deleted: number }> {
    const endpoint = await this.getEndpoint(slug);
    const deleted = await this.store.clearEventsByEndpoint(endpoint.id);
    return { deleted };
  }

  async replayEvent(
    eventId: string,
    targetUrl: string,
    allowedEchoOrigin?: string,
  ): Promise<ReplayAttempt> {
    const validation = validateReplayTarget(targetUrl, allowedEchoOrigin);
    if (!validation.valid || !validation.normalizedUrl) {
      throw new HttpError(400, validation.reason || 'Invalid replay target URL');
    }

    const event = await this.store.findEventById(eventId);
    if (!event) {
      throw new HttpError(404, `Event "${eventId}" not found`);
    }

    const startedAt = this.now();
    let responseStatus: number | null = null;
    let responseSnippet = '';
    let errorMessage: string | null = null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const forwardHeaders: Record<string, string> = {
        'content-type': event.contentType || 'application/json',
        'x-hookpulse-replayed': 'true',
        'x-hookpulse-original-event-id': event.id,
      };
      if (event.idempotencyKey) {
        forwardHeaders['idempotency-key'] = event.idempotencyKey;
      }

      const res = await this.fetchImpl(validation.normalizedUrl, {
        method: event.method === 'GET' ? 'POST' : event.method,
        headers: forwardHeaders,
        body: event.rawBody,
        signal: controller.signal,
      });

      responseStatus = res.status;
      responseSnippet = (await res.text()).slice(0, 600);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Replay network error';
    } finally {
      clearTimeout(timeout);
    }

    const attempt: ReplayAttempt = {
      id: randomUUID(),
      eventId: event.id,
      targetUrl: validation.normalizedUrl,
      responseStatus,
      durationMs: Math.max(1, this.now() - startedAt),
      responseSnippet,
      errorMessage,
      attemptedAt: new Date(this.now()).toISOString(),
    };

    return this.store.saveReplayAttempt(attempt);
  }

  /**
   * Helper for the built-in simulator so visitors can fire real signed or tampered webhooks.
   */
  signForEndpoint(endpoint: Endpoint, rawBody: string): string {
    return signWebhookPayload(rawBody, endpoint.signingSecret, Math.floor(this.now() / 1000));
  }
}
