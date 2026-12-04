import { getStore } from '@netlify/blobs';
import type { Endpoint, ReplayAttempt, WebhookEvent, WebhookStore } from '../../../src/core/types';

/**
 * Persistent Netlify Blobs adapter implementing `WebhookStore`.
 * Uses strong consistency so newly ingested webhooks and replay attempts
 * are immediately visible to the split-pane UI.
 */
export class BlobWebhookStore implements WebhookStore {
  private get store() {
    return getStore({ name: 'hookpulse-data', consistency: 'strong' });
  }

  async createEndpoint(endpoint: Endpoint): Promise<Endpoint> {
    await this.store.setJSON(`endpoints/${endpoint.slug}`, endpoint);
    return { ...endpoint };
  }

  async findEndpointBySlug(slug: string): Promise<Endpoint | null> {
    const found = await this.store.get(`endpoints/${slug}`, { type: 'json' }) as Endpoint | null;
    return found ? { ...found } : null;
  }

  async saveEvent(event: WebhookEvent): Promise<{ event: WebhookEvent; deduplicated: boolean }> {
    if (event.idempotencyKey) {
      const idemKey = `idempotency/${event.endpointId}/${encodeURIComponent(event.idempotencyKey)}`;
      const write = await this.store.setJSON(idemKey, { eventId: event.id }, { onlyIfNew: true });
      if (!write.modified) {
        const ref = await this.store.get(idemKey, { type: 'json' }) as { eventId: string } | null;
        if (ref?.eventId) {
          const existing = await this.store.get(`events/${ref.eventId}`, { type: 'json' }) as WebhookEvent | null;
          if (existing) {
            return { event: existing, deduplicated: true };
          }
        }
      }
    }

    await Promise.all([
      this.store.setJSON(`events/${event.id}`, event),
      this.store.setJSON(`ep-events/${event.endpointId}/${event.id}`, event),
    ]);
    return { event: { ...event }, deduplicated: false };
  }

  async findEventById(eventId: string): Promise<WebhookEvent | null> {
    const found = await this.store.get(`events/${eventId}`, { type: 'json' }) as WebhookEvent | null;
    if (!found) return null;
    const replays = await this.listReplayAttempts(eventId);
    return { ...found, replays };
  }

  async listEventsByEndpoint(endpointId: string, limit = 50): Promise<WebhookEvent[]> {
    const { blobs } = await this.store.list({ prefix: `ep-events/${endpointId}/` });
    if (blobs.length === 0) return [];

    const rawEvents = await Promise.all(
      blobs.map((b) => this.store.get(b.key, { type: 'json' }) as Promise<WebhookEvent | null>),
    );

    const sorted = rawEvents
      .filter((e): e is WebhookEvent => e !== null)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, limit);

    return Promise.all(
      sorted.map(async (ev) => ({
        ...ev,
        replays: await this.listReplayAttempts(ev.id),
      })),
    );
  }

  async clearEventsByEndpoint(endpointId: string): Promise<number> {
    const { blobs } = await this.store.list({ prefix: `ep-events/${endpointId}/` });
    const { blobs: idemBlobs } = await this.store.list({ prefix: `idempotency/${endpointId}/` });

    await Promise.all([
      ...blobs.map(async (b) => {
        const eventId = b.key.split('/').pop();
        await this.store.delete(b.key);
        if (eventId) {
          await this.store.delete(`events/${eventId}`);
          const { blobs: rBlobs } = await this.store.list({ prefix: `replays/${eventId}/` });
          await Promise.all(rBlobs.map((rb) => this.store.delete(rb.key)));
        }
      }),
      ...idemBlobs.map((b) => this.store.delete(b.key)),
    ]);

    return blobs.length;
  }

  async saveReplayAttempt(attempt: ReplayAttempt): Promise<ReplayAttempt> {
    await this.store.setJSON(`replays/${attempt.eventId}/${attempt.id}`, attempt);
    return { ...attempt };
  }

  async listReplayAttempts(eventId: string): Promise<ReplayAttempt[]> {
    const { blobs } = await this.store.list({ prefix: `replays/${eventId}/` });
    if (blobs.length === 0) return [];

    const attempts = await Promise.all(
      blobs.map((b) => this.store.get(b.key, { type: 'json' }) as Promise<ReplayAttempt | null>),
    );

    return attempts
      .filter((a): a is ReplayAttempt => a !== null)
      .sort((a, b) => b.attemptedAt.localeCompare(a.attemptedAt))
      .slice(0, 30);
  }

  async pruneOldEvents(endpointId: string, keepLatest: number): Promise<void> {
    const { blobs } = await this.store.list({ prefix: `ep-events/${endpointId}/` });
    if (blobs.length <= keepLatest) return;

    const rawEvents = await Promise.all(
      blobs.map((b) => this.store.get(b.key, { type: 'json' }) as Promise<WebhookEvent | null>),
    );

    const sorted = rawEvents
      .filter((e): e is WebhookEvent => e !== null)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

    const stale = sorted.slice(keepLatest);
    await Promise.all(
      stale.map(async (ev) => {
        await this.store.delete(`ep-events/${endpointId}/${ev.id}`);
        await this.store.delete(`events/${ev.id}`);
        if (ev.idempotencyKey) {
          await this.store.delete(`idempotency/${endpointId}/${encodeURIComponent(ev.idempotencyKey)}`);
        }
      }),
    );
  }
}
