import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SignatureStatus } from './types';

export const DEFAULT_TOLERANCE_SEC = 300; // 5 minutes replay-attack window

export interface VerificationResult {
  status: SignatureStatus;
  reason: string | null;
  timestamp: number | null;
}

/**
 * Generates a Stripe-style timestamped HMAC-SHA256 signature header:
 * `t=<unix_seconds>,v1=<hex_hmac>`
 */
export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
): string {
  const signedContent = `${timestampSec}.${rawBody}`;
  const digest = createHmac('sha256', secret).update(signedContent, 'utf8').digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

/**
 * Verifies a timestamped HMAC-SHA256 signature header using constant-time comparison
 * (`crypto.timingSafeEqual`) to prevent timing side-channel attacks.
 */
export function verifyWebhookSignature(
  rawBody: string,
  secret: string,
  signatureHeader: string | undefined | null,
  nowSec: number = Math.floor(Date.now() / 1000),
  toleranceSec: number = DEFAULT_TOLERANCE_SEC,
): VerificationResult {
  if (!signatureHeader || !signatureHeader.trim()) {
    return { status: 'unsigned', reason: 'Missing X-HookPulse-Signature header', timestamp: null };
  }

  const parts = new Map<string, string>();
  for (const segment of signatureHeader.split(',')) {
    const eqIdx = segment.indexOf('=');
    if (eqIdx > 0) {
      parts.set(segment.slice(0, eqIdx).trim(), segment.slice(eqIdx + 1).trim());
    }
  }

  const tsStr = parts.get('t');
  const providedSig = parts.get('v1');
  if (!tsStr || !providedSig || !/^\d+$/.test(tsStr) || !/^[a-f0-9]+$/i.test(providedSig)) {
    return { status: 'invalid', reason: 'Malformed signature header (expected t=<unix>,v1=<hex>)', timestamp: null };
  }

  const timestamp = Number(tsStr);
  if (Math.abs(nowSec - timestamp) > toleranceSec) {
    return {
      status: 'expired',
      reason: `Timestamp skew exceeds ${toleranceSec}s tolerance window`,
      timestamp,
    };
  }

  const expectedHex = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(providedSig.toLowerCase(), 'hex');

  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    return { status: 'invalid', reason: 'HMAC-SHA256 digest mismatch (payload or secret tampered)', timestamp };
  }

  return { status: 'verified', reason: null, timestamp };
}
