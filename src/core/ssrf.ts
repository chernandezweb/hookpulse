export interface UrlValidationResult {
  valid: boolean;
  reason?: string;
  normalizedUrl?: string;
}

function isPrivateIpv4(host: string): boolean {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n < 0 || n > 255)) return true;

  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;               // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 169 && b === 254) return true;                          // 169.254.0.0/16 (AWS/GCP/Azure metadata)
  if (a === 172 && b >= 16 && b <= 31) return true;                 // 172.16.0.0/12
  if (a === 192 && b === 168) return true;                          // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true;                // 100.64.0.0/10 (CGNAT)
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === '::1' || clean === '::' || clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) {
    return true;
  }
  if (clean.startsWith('::ffff:')) {
    return isPrivateIpv4(clean.slice(7));
  }
  return false;
}

/**
 * Validates outbound webhook replay URLs to prevent Server-Side Request Forgery (SSRF).
 * Allows public HTTPS targets and (optionally) the same-origin built-in `/api/echo-sink` demo receiver.
 */
export function validateReplayTarget(
  rawUrl: string,
  allowedEchoOrigin?: string,
): UrlValidationResult {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Target URL is required' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL format' };
  }

  // Allow the built-in echo-sink on the same origin for instant self-contained demos
  if (allowedEchoOrigin) {
    try {
      const allowed = new URL(allowedEchoOrigin);
      if (parsed.origin === allowed.origin && parsed.pathname.startsWith('/api/echo-sink')) {
        return { valid: true, normalizedUrl: parsed.toString() };
      }
    } catch {
      // ignore invalid allowedEchoOrigin
    }
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only public HTTPS URLs are allowed for external replay targets' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Embedded credentials in replay URLs are not permitted' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isPrivateIpv4(host) ||
    isPrivateIpv6(host)
  ) {
    return { valid: false, reason: 'Private, loopback, and metadata network addresses are blocked (SSRF protection)' };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}
