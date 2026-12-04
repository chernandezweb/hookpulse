import { describe, expect, it } from 'vitest';
import { signWebhookPayload, verifyWebhookSignature } from '../hmac';

describe('HMAC-SHA256 webhook signature seam', () => {
  const secret = 'whsec_test_secret_123';
  const payload = JSON.stringify({ event: 'payment_intent.succeeded', amount: 4900 });
  const nowSec = 1_750_000_000;

  it('verifies a freshly signed payload', () => {
    const header = signWebhookPayload(payload, secret, nowSec);
    const result = verifyWebhookSignature(payload, secret, header, nowSec + 10);
    expect(result.status).toBe('verified');
    expect(result.reason).toBeNull();
    expect(result.timestamp).toBe(nowSec);
  });

  it('rejects a tampered body with invalid status', () => {
    const header = signWebhookPayload(payload, secret, nowSec);
    const tampered = JSON.stringify({ event: 'payment_intent.succeeded', amount: 999999 });
    const result = verifyWebhookSignature(tampered, secret, header, nowSec + 5);
    expect(result.status).toBe('invalid');
    expect(result.reason).toContain('mismatch');
  });

  it('rejects signatures outside the 5-minute replay tolerance window', () => {
    const header = signWebhookPayload(payload, secret, nowSec - 400);
    const result = verifyWebhookSignature(payload, secret, header, nowSec);
    expect(result.status).toBe('expired');
  });

  it('marks missing signature headers as unsigned', () => {
    expect(verifyWebhookSignature(payload, secret, undefined, nowSec).status).toBe('unsigned');
    expect(verifyWebhookSignature(payload, secret, '', nowSec).status).toBe('unsigned');
  });

  it('rejects malformed signature headers cleanly without throwing', () => {
    const result = verifyWebhookSignature(payload, secret, 'not-a-valid-header', nowSec);
    expect(result.status).toBe('invalid');
  });
});
