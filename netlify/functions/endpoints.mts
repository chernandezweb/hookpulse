import type { Config, Context } from '@netlify/functions';
import { verifyTurnstileToken } from '../../src/core/turnstile';
import { errorResponse, getWebhookService } from './_lib/runtime';

export default async (req: Request, context: Context) => {
  const service = getWebhookService();

  try {
    if (req.method === 'POST') {
      let label = 'Webhook Inbox';
      let turnstileToken: string | undefined;
      try {
        const body = (await req.json()) as { label?: string; turnstileToken?: string };
        if (body?.label) label = body.label;
        if (typeof body?.turnstileToken === 'string') turnstileToken = body.turnstileToken;
      } catch {
        // default label
      }

      // Enforce Cloudflare Turnstile server-side Siteverify when configured in env.
      const turnstileSecret = process.env.TURNSTILE_SECRET;
      const turnstileHostnames = (process.env.TURNSTILE_HOSTNAMES ?? '')
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);

      if (turnstileSecret && turnstileHostnames.length > 0) {
        const clientIp =
          req.headers.get('x-nf-client-connection-ip') ??
          req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
          null;

        const verified = await verifyTurnstileToken({
          token: turnstileToken ?? req.headers.get('cf-turnstile-response'),
          secret: turnstileSecret,
          expectedAction: 'create_inbox',
          expectedHostnames: turnstileHostnames,
          remoteIp: clientIp,
        });

        if (!verified.ok) {
          return Response.json(
            { error: verified.reason ?? 'Bot verification failed' },
            { status: 403 },
          );
        }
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
