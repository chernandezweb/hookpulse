import { describe, expect, it, vi } from 'vitest';
import { verifyTurnstileToken } from '../turnstile';

function mockFetch(status: number, body: unknown): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  ) as unknown as typeof fetch;
}

describe('verifyTurnstileToken', () => {
  const base = {
    secret: 'test-secret',
    expectedAction: 'create_inbox',
    expectedHostnames: ['hookpulse.netlify.app'],
    remoteIp: '203.0.113.10',
  };

  it('passes when siteverify returns success with matching action and hostname', async () => {
    const fetchImpl = mockFetch(200, {
      success: true,
      action: 'create_inbox',
      hostname: 'hookpulse.netlify.app',
    });

    const result = await verifyTurnstileToken({ ...base, token: 'valid-token', fetchImpl });
    expect(result).toEqual({ ok: true });
  });

  it('rejects empty or oversized tokens without calling Cloudflare', async () => {
    const fetchImpl = mockFetch(200, { success: true });
    expect((await verifyTurnstileToken({ ...base, token: '', fetchImpl })).ok).toBe(false);
    expect((await verifyTurnstileToken({ ...base, token: 'x'.repeat(2049), fetchImpl })).ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects when action does not match', async () => {
    const fetchImpl = mockFetch(200, {
      success: true,
      action: 'login',
      hostname: 'hookpulse.netlify.app',
    });
    const result = await verifyTurnstileToken({ ...base, token: 'tok', fetchImpl });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('action');
  });

  it('rejects when hostname is not in the allowlist', async () => {
    const fetchImpl = mockFetch(200, {
      success: true,
      action: 'create_inbox',
      hostname: 'evil.example.com',
    });
    const result = await verifyTurnstileToken({ ...base, token: 'tok', fetchImpl });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('hostname');
  });

  it('fails closed on non-2xx or network error', async () => {
    const errFetch = vi.fn(async () => {
      throw new Error('network timeout');
    }) as unknown as typeof fetch;
    const result = await verifyTurnstileToken({ ...base, token: 'tok', fetchImpl: errFetch });
    expect(result.ok).toBe(false);
  });
});
