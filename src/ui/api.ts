import type { Endpoint, ReplayAttempt, WebhookEvent } from '../core/types';

export type SimulatorPreset =
  | 'payment_succeeded'
  | 'subscription_canceled'
  | 'tampered_signature'
  | 'duplicate_key';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function createEndpoint(
  label = 'Webhook Inbox',
  turnstileToken?: string,
): Promise<Endpoint> {
  const data = await requestJson<{ endpoint: Endpoint }>('/api/endpoints', {
    method: 'POST',
    body: JSON.stringify({ label, turnstileToken }),
  });
  return data.endpoint;
}

export async function getEndpoint(slug: string): Promise<Endpoint> {
  const data = await requestJson<{ endpoint: Endpoint }>(`/api/endpoints/${encodeURIComponent(slug)}`);
  return data.endpoint;
}

export async function listEvents(slug: string): Promise<WebhookEvent[]> {
  const data = await requestJson<{ events: WebhookEvent[] }>(
    `/api/endpoints/${encodeURIComponent(slug)}/events`,
  );
  return data.events;
}

export async function clearEvents(slug: string): Promise<{ deleted: number }> {
  return requestJson<{ deleted: number }>(`/api/endpoints/${encodeURIComponent(slug)}/events`, {
    method: 'DELETE',
  });
}

export async function simulateWebhook(
  slug: string,
  preset: SimulatorPreset,
): Promise<{ event: WebhookEvent; deduplicated: boolean }> {
  return requestJson<{ event: WebhookEvent; deduplicated: boolean }>(
    `/api/endpoints/${encodeURIComponent(slug)}/simulate`,
    {
      method: 'POST',
      body: JSON.stringify({ preset }),
    },
  );
}

export async function replayEvent(
  eventId: string,
  targetUrl: string,
): Promise<ReplayAttempt> {
  const data = await requestJson<{ attempt: ReplayAttempt }>(
    `/api/events/${encodeURIComponent(eventId)}/replay`,
    {
      method: 'POST',
      body: JSON.stringify({ targetUrl }),
    },
  );
  return data.attempt;
}
