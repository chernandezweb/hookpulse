import { randomUUID } from 'node:crypto';
import type { Config, Context } from '@netlify/functions';
import { signWebhookPayload } from '../../src/core/hmac';
import { errorResponse, getWebhookService } from './_lib/runtime';

type PresetType = 'payment_succeeded' | 'subscription_canceled' | 'tampered_signature' | 'duplicate_key';

const PRESET_BODIES: Record<PresetType, () => Record<string, unknown>> = {
  payment_succeeded: () => ({
    id: `evt_${randomUUID().slice(0, 12)}`,
    type: 'payment_intent.succeeded',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        amount: 12900,
        currency: 'cad',
        customer: 'cus_montreal_01',
        status: 'succeeded',
      },
    },
  }),
  subscription_canceled: () => ({
    id: `evt_${randomUUID().slice(0, 12)}`,
    type: 'customer.subscription.deleted',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        plan: 'pro_annual',
        cancel_reason: 'user_requested',
        effective_at: new Date().toISOString(),
      },
    },
  }),
  tampered_signature: () => ({
    id: `evt_${randomUUID().slice(0, 12)}`,
    type: 'payout.created',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        amount: 99999900,
        currency: 'usd',
        note: 'Payload modified in transit after signing',
      },
    },
  }),
  duplicate_key: () => ({
    id: 'evt_idempotent_demo_001',
    type: 'order.fulfilled',
    data: {
      order_id: 'ORD-2026-8841',
      status: 'fulfilled',
    },
  }),
};

export default async (req: Request, context: Context) => {
  const service = getWebhookService();

  try {
    const slug = context.params.slug;
    if (!slug) {
      return Response.json({ error: 'Endpoint slug is required' }, { status: 400 });
    }

    const endpoint = await service.getEndpoint(slug);
    const body = (await req.json().catch(() => ({}))) as { preset?: PresetType; customBody?: string };
    const preset: PresetType = body.preset && body.preset in PRESET_BODIES ? body.preset : 'payment_succeeded';

    const rawBody = body.customBody?.trim() || JSON.stringify(PRESET_BODIES[preset](), null, 2);
    const nowSec = Math.floor(Date.now() / 1000);

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': 'HookPulse-Simulator/1.0',
      'x-hookpulse-event': preset,
    };

    if (preset === 'tampered_signature') {
      // Sign a different payload so verification fails cleanly
      headers['x-hookpulse-signature'] = signWebhookPayload('{"amount":100}', endpoint.signingSecret, nowSec);
    } else {
      headers['x-hookpulse-signature'] = signWebhookPayload(rawBody, endpoint.signingSecret, nowSec);
    }

    if (preset === 'duplicate_key') {
      headers['idempotency-key'] = 'idem_demo_ord_8841';
    } else {
      headers['idempotency-key'] = `idem_${randomUUID().slice(0, 10)}`;
    }

    const result = await service.ingestWebhook({
      slug,
      method: 'POST',
      headers,
      queryParams: { source: 'simulator', preset },
      rawBody,
      sourceIp: context.ip || '127.0.0.1',
    });

    return Response.json(result, { status: result.deduplicated ? 200 : 201 });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: '/api/endpoints/:slug/simulate',
  method: ['POST'],
};
