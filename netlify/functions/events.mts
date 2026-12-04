import type { Config, Context } from '@netlify/functions';
import { errorResponse, getWebhookService } from './_lib/runtime';

export default async (req: Request, context: Context) => {
  const service = getWebhookService();

  try {
    const slug = context.params.slug;
    if (!slug) {
      return Response.json({ error: 'Endpoint slug is required' }, { status: 400 });
    }

    if (req.method === 'GET') {
      const url = new URL(req.url);
      const limit = Number(url.searchParams.get('limit') || '50');
      const events = await service.listEvents(slug, Number.isFinite(limit) ? limit : 50);
      return Response.json({ events }, { status: 200 });
    }

    if (req.method === 'DELETE') {
      const result = await service.clearEvents(slug);
      return Response.json(result, { status: 200 });
    }

    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: '/api/endpoints/:slug/events',
  method: ['GET', 'DELETE'],
};
