import { describe, expect, it } from 'vitest';
import { signWebhookPayload } from '../hmac';
import { HttpError, WebhookService } from '../service';
import { InMemoryWebhookStore } from '../store';

describe('WebhookService core behavior seam', () => {
  it('creates an endpoint and verifies signed vs tampered webhook ingestion', async () => {
    const store = new InMemoryWebhookStore();
    const service = new WebhookService(store, { now: () => 1_750_000_000_000 });
    const ep = await service.createEndpoint('Stripe Prod');

    const body = JSON.stringify({ type: 'invoice.paid', total: 2500 });
    const sig = signWebhookPayload(body, ep.signingSecret, 1_750_000_000);

    const verified = await service.ingestWebhook({
      slug: ep.slug,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hookpulse-signature': sig },
      queryParams: {},
      rawBody: body,
      sourceIp: '203.0.113.10',
    });

    expect(verified.deduplicated).toBe(false);
    expect(verified.event.signatureStatus).toBe('verified');

    const tampered = await service.ingestWebhook({
      slug: ep.slug,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hookpulse-signature': sig },
      queryParams: {},
      rawBody: '{"type":"invoice.paid","total":999999}',
      sourceIp: '203.0.113.10',
    });

    expect(tampered.event.signatureStatus).toBe('invalid');
  });

  it('deduplicates repeated deliveries with the same Idempotency-Key', async () => {
    const store = new InMemoryWebhookStore();
    const service = new WebhookService(store);
    const ep = await service.createEndpoint('Orders');

    const first = await service.ingestWebhook({
      slug: ep.slug,
      method: 'POST',
      headers: { 'idempotency-key': 'evt_unique_42' },
      queryParams: {},
      rawBody: '{"orderId":42}',
    });
    const duplicate = await service.ingestWebhook({
      slug: ep.slug,
      method: 'POST',
      headers: { 'idempotency-key': 'evt_unique_42' },
      queryParams: {},
      rawBody: '{"orderId":42}',
    });

    expect(first.deduplicated).toBe(false);
    expect(duplicate.deduplicated).toBe(true);
    expect(duplicate.event.id).toBe(first.event.id);
    expect((await service.listEvents(ep.slug)).length).toBe(1);
  });

  it('enforces per-IP sliding-window rate limiting', async () => {
    const store = new InMemoryWebhookStore();
    const service = new WebhookService(store, { rateLimitPerMinute: 2, now: () => 1_750_000_000_000 });
    const ep = await service.createEndpoint('Rate Test');

    await service.ingestWebhook({ slug: ep.slug, method: 'POST', headers: {}, queryParams: {}, rawBody: '{}', sourceIp: '1.2.3.4' });
    await service.ingestWebhook({ slug: ep.slug, method: 'POST', headers: {}, queryParams: {}, rawBody: '{}', sourceIp: '1.2.3.4' });

    await expect(
      service.ingestWebhook({ slug: ep.slug, method: 'POST', headers: {}, queryParams: {}, rawBody: '{}', sourceIp: '1.2.3.4' }),
    ).rejects.toMatchObject({ statusCode: 429 });
  });

  it('replays a captured event to a safe target and records response metadata', async () => {
    const store = new InMemoryWebhookStore();
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ received: true }), { status: 200 });
    const service = new WebhookService(store, { fetchImpl: fakeFetch });
    const ep = await service.createEndpoint('Replay Test');

    const { event } = await service.ingestWebhook({
      slug: ep.slug,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      queryParams: {},
      rawBody: '{"hello":"world"}',
    });

    const attempt = await service.replayEvent(event.id, 'https://webhook.example.com/hook');
    expect(attempt.responseStatus).toBe(200);
    expect(attempt.responseSnippet).toContain('received');
    expect(attempt.errorMessage).toBeNull();

    await expect(
      service.replayEvent(event.id, 'https://169.254.169.254/latest/meta-data/'),
    ).rejects.toBeInstanceOf(HttpError);
  });
});
