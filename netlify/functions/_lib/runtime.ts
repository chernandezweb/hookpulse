import { HttpError, WebhookService } from '../../../src/core/service';
import { InMemoryWebhookStore } from '../../../src/core/store';
import { BlobWebhookStore } from './blobStore';

let cachedService: WebhookService | null = null;

export function getWebhookService(): WebhookService {
  if (!cachedService) {
    const isNetlifyRuntime = Boolean(
      process.env.NETLIFY === 'true' ||
      process.env.SITE_ID ||
      process.env.NETLIFY_BLOBS_CONTEXT,
    );
    const store = isNetlifyRuntime ? new BlobWebhookStore() : new InMemoryWebhookStore();
    cachedService = new WebhookService(store);
  }
  return cachedService;
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    return Response.json({ error: err.message }, { status: err.statusCode });
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  return Response.json({ error: message }, { status: 500 });
}

export function headersToRecord(headers: Headers): Record<string, string> {
  const rec: Record<string, string> = {};
  headers.forEach((value, key) => {
    rec[key.toLowerCase()] = value;
  });
  return rec;
}

export function queryToRecord(url: URL): Record<string, string> {
  const rec: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    rec[key] = value;
  });
  return rec;
}
