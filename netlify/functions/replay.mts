import type { Config, Context } from '@netlify/functions';
import { errorResponse, getWebhookService } from './_lib/runtime';

export default async (req: Request, context: Context) => {
  const service = getWebhookService();

  try {
    const eventId = context.params.id;
    if (!eventId) {
      return Response.json({ error: 'Event ID is required' }, { status: 400 });
    }

    const body = (await req.json()) as { targetUrl?: string };
    if (!body?.targetUrl) {
      return Response.json({ error: 'targetUrl is required' }, { status: 400 });
    }

    const origin = new URL(req.url).origin;
    const attempt = await service.replayEvent(eventId, body.targetUrl, origin);
    return Response.json({ attempt }, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: '/api/events/:id/replay',
  method: ['POST'],
};
