import type { Endpoint, ReplayAttempt, WebhookEvent, WebhookStore } from './types';

/**
 * In-memory adapter implementing `WebhookStore`.
 * Used for fast, deterministic TDD tests without external DB mocks.
 */
export class InMemoryWebhookStore implements WebhookStore {
  private endpoints = new Map<string, Endpoint>();
  private events = new Map<string, WebhookEvent>();
  private replays = new Map<string, ReplayAttempt[]>();

  async createEndpoint(endpoint: Endpoint): Promise<Endpoint> {
    this.endpoints.set(endpoint.slug, { ...endpoint });
    return { ...endpoint };
  }

  async findEndpointBySlug(slug: string): Promise<Endpoint | null> {
    const found = this.endpoints.get(slug);
    return found ? { ...found } : null;
  }

  async saveEvent(event: WebhookEvent): Promise<{ event: WebhookEvent; deduplicated: boolean }> {
    if (event.idempotencyKey) {
      for (const existing of this.events.values()) {
        if (
          existing.endpointId === event.endpointId &&
          existing.idempotencyKey === event.idempotencyKey
        ) {
          return { event: { ...existing }, deduplicated: true };
        }
      }
    }
    this.events.set(event.id, { ...event });
    return { event: { ...event }, deduplicated: false };
  }

  async findEventById(eventId: string): Promise<WebhookEvent | null> {
    const found = this.events.get(eventId);
    if (!found) return null;
    return { ...found, replays: await this.listReplayAttempts(eventId) };
  }

  async listEventsByEndpoint(endpointId: string, limit = 50): Promise<WebhookEvent[]> {
    const matching = Array.from(this.events.values())
      .filter((e) => e.endpointId === endpointId)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, limit);

    return Promise.all(
      matching.map(async (e) => ({
        ...e,
        replays: await this.listReplayAttempts(e.id),
      })),
    );
  }

  async clearEventsByEndpoint(endpointId: string): Promise<number> {
    let removed = 0;
    for (const [id, ev] of this.events.entries()) {
      if (ev.endpointId === endpointId) {
        this.events.delete(id);
        this.replays.delete(id);
        removed++;
      }
    }
    return removed;
  }

  async saveReplayAttempt(attempt: ReplayAttempt): Promise<ReplayAttempt> {
    const list = this.replays.get(attempt.eventId) ?? [];
    list.unshift({ ...attempt });
    this.replays.set(attempt.eventId, list);
    return { ...attempt };
  }

  async listReplayAttempts(eventId: string): Promise<ReplayAttempt[]> {
    return [...(this.replays.get(eventId) ?? [])];
  }

  async pruneOldEvents(endpointId: string, keepLatest: number): Promise<void> {
    const matching = Array.from(this.events.values())
      .filter((e) => e.endpointId === endpointId)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    for (const stale of matching.slice(keepLatest)) {
      this.events.delete(stale.id);
      this.replays.delete(stale.id);
    }
  }
}
