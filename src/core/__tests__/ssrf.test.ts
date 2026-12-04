import { describe, expect, it } from 'vitest';
import { validateReplayTarget } from '../ssrf';

describe('SSRF replay target validation seam', () => {
  it('allows public HTTPS endpoints', () => {
    const res = validateReplayTarget('https://api.example.com/webhooks/stripe');
    expect(res.valid).toBe(true);
  });

  it('allows same-origin built-in echo-sink for local/demo replay', () => {
    const res = validateReplayTarget(
      'http://localhost:8888/api/echo-sink?mode=ok',
      'http://localhost:8888',
    );
    expect(res.valid).toBe(true);
  });

  it('blocks loopback, private RFC1918, and cloud metadata IPs', () => {
    const blocked = [
      'https://127.0.0.1/admin',
      'https://localhost/secret',
      'https://10.0.0.5/internal',
      'https://192.168.1.1/router',
      'https://172.16.0.10/db',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/internal',
      'http://api.example.com/insecure',
      'file:///etc/passwd',
    ];
    for (const url of blocked) {
      expect(validateReplayTarget(url).valid, `expected ${url} to be blocked`).toBe(false);
    }
  });
});
