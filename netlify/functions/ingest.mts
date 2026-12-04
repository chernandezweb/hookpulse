import type { Config, Context } from '@netlify/functions';
import { errorResponse, getWebhookService, headersToRecord, queryToRecord } from './_lib/runtime';

export default async (req: Request, context: Context) => {
  const service = getWebhookService();

  try {
    const slug = context.params.slug;
    if (!slug) {
      return Response.json({ error: 'Endpoint slug is required' }, { status: 400 });
    }

    const url = new URL(req.url);
    const rawBody = req.method === 'GET' ? '' : await req.text();

    const result = await service.ingestWebhook({
      slug,
      method: req.method,
      headers: headersToRecord(req.headers),
      queryParams: queryToRecord(url),
      rawBody,
      sourceIp: context.ip || null,
    });

    return Response.json(
      {
        ok: true,
        eventId: result.event.id,
        signatureStatus: result.event.signatureStatus,
        deduplicated: result.deduplicated,
        receivedAt: result.event.receivedAt,
      },
      { status: result.deduplicated ? 200 : 202 },
    );
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: '/hooks/:slug',
  method: ['POST', 'PUT', 'PATCH', 'GET'],
};
