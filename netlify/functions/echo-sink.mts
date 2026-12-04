import type { Config } from '@netlify/functions';

/**
 * Built-in safe demo receiver so visitors can test 1-click event replay
 * with either a healthy 200 OK response or a simulated 503 downstream outage.
 */
export default async (req: Request) => {
  const url = new URL(req.url);
  const mode = url.searchParams.get('mode') || 'ok';
  const bodyText = await req.text();

  if (mode === 'fail') {
    return Response.json(
      {
        received: false,
        error: 'Simulated downstream 503 Service Unavailable (chaos mode)',
        bytesReceived: bodyText.length,
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    );
  }

  return Response.json(
    {
      received: true,
      replayed: req.headers.get('x-hookpulse-replayed') === 'true',
      originalEventId: req.headers.get('x-hookpulse-original-event-id'),
      idempotencyKey: req.headers.get('idempotency-key'),
      bytesReceived: bodyText.length,
      timestamp: new Date().toISOString(),
    },
    { status: 200 },
  );
};

export const config: Config = {
  path: '/api/echo-sink',
  method: ['POST', 'PUT', 'PATCH'],
};
