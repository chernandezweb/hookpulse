import type { Config, Context } from '@netlify/functions';
import { errorResponse, getWebhookService } from './_lib/runtime';

export default async (req: Request, context: Context) => {
  const service = getWebhookService();

  try {
    if (req.method === 'POST') {
      let label = 'Webhook Inbox';
      try {
        const body = (await req.json()) as { label?: string };
        if (body?.label) label = body.label;
      } catch {
        // default label
      }
      const endpoint = await service.createEndpoint(label);
      return Response.json({ endpoint }, { status: 201 });
    }

    if (req.method === 'GET') {
      const slug = context.params.slug;
      if (!slug) {
        return Response.json({ error: 'Endpoint slug is required' }, { status: 400 });
      }
      const endpoint = await service.getEndpoint(slug);
      return Response.json({ endpoint }, { status: 200 });
    }

    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: ['/api/endpoints', '/api/endpoints/:slug'],
  method: ['GET', 'POST'],
};
