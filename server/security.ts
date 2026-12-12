import type express from 'express';
import type { AdPlacement, PlaylistSlot, TextStyleConfig } from '../src/types/signage';

// ============================================================================
// 1. Sliding-Window Rate Limiter (Brute-Force Protection)
// ============================================================================

interface RateLimitBucket {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, RateLimitBucket>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(maxAttempts: number, windowMs: number) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  check(key: string, nowMs = Date.now()): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const cutoff = nowMs - this.windowMs;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      this.buckets.set(key, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= this.maxAttempts) {
      const oldest = bucket.timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    bucket.timestamps.push(nowMs);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxAttempts - bucket.timestamps.length),
      retryAfterSec: 0,
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  prune(nowMs = Date.now()): void {
    const cutoff = nowMs - this.windowMs;
    for (const [key, bucket] of this.buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
      if (bucket.timestamps.length === 0) {
        this.buckets.delete(key);
      }
    }
  }
}

export function getClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

export function createRateLimitMiddleware(
  limiter: SlidingWindowRateLimiter,
  scope: string,
  errorMessage: string
): express.RequestHandler {
  return (req, res, next) => {
    const key = `${scope}:${getClientIp(req)}`;
    const result = limiter.check(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: `${errorMessage} Try again in ${result.retryAfterSec} seconds.`,
      });
      return;
    }
    next();
  };
}

// ============================================================================
// 2. HTTP Security Headers & Same-Origin Verification
// ============================================================================

export function securityHeadersMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
  );
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

  // Emit HSTS when served over HTTPS (directly or behind TLS-terminating proxy)
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (req.secure || forwardedProto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // Prevent browser caching of authenticated API JSON responses
  if (req.path.startsWith('/api/') && !req.path.startsWith('/api/uploads/')) {
    res.setHeader('Cache-Control', 'no-store');
  }

  next();
}

export function isSameOriginWebSocket(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  forwardedHostHeader?: string | string[]
): boolean {
  // Non-browser clients without Origin header are allowed to reach token auth handshake
  if (!originHeader) return true;
  try {
    const parsedOrigin = new URL(originHeader);
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
      return false;
    }
    const candidateHosts = new Set<string>();
    if (hostHeader) candidateHosts.add(hostHeader.toLowerCase());
    if (typeof forwardedHostHeader === 'string') {
      forwardedHostHeader
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean)
        .forEach((h) => candidateHosts.add(h));
    }
    if (candidateHosts.size === 0) return false;
    return candidateHosts.has(parsedOrigin.host.toLowerCase());
  } catch {
    return false;
  }
}

// ============================================================================
// 3. Strict Server-Side Input Validation & Sanitization
// ============================================================================

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const VALID_PLACEMENTS = new Set<AdPlacement>([
  'fullscreen',
  'section-0',
  'section-1',
  'section-2',
  'playlist-interstitial',
]);

const VALID_SLOTS = new Set<PlaylistSlot>(['default', 'morning', 'afternoon', 'evening']);
const VALID_FONT_FAMILIES = new Set(['sans', 'display', 'serif', 'mono']);
const VALID_FONT_WEIGHTS = new Set(['normal', 'semibold', 'bold']);
const VALID_FONT_STYLES = new Set(['normal', 'italic']);
const VALID_TEXT_ALIGNS = new Set(['left', 'center', 'right']);
const VALID_SCROLL_MODES = new Set(['none', 'horizontal', 'vertical', 'rotate']);

export function sanitizeHexColor(raw: unknown, fallback: string): string {
  const value = String(raw ?? '').trim();
  return HEX_COLOR_RE.test(value) ? value.toUpperCase() : fallback;
}

export function sanitizePlacement(raw: unknown): AdPlacement {
  const value = String(raw ?? '').trim() as AdPlacement;
  return VALID_PLACEMENTS.has(value) ? value : 'fullscreen';
}

export function sanitizePlaylistSlot(raw: unknown): PlaylistSlot {
  const value = String(raw ?? '').trim() as PlaylistSlot;
  return VALID_SLOTS.has(value) ? value : 'default';
}

export function isValidTimeHHMM(raw: unknown): boolean {
  return TIME_HHMM_RE.test(String(raw ?? '').trim());
}

export function sanitizeDaysOfWeek(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [0, 1, 2, 3, 4, 5, 6];
  const unique = Array.from(
    new Set(
      raw
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    )
  ).sort((a, b) => a - b);
  return unique.length > 0 ? unique : [0, 1, 2, 3, 4, 5, 6];
}

export function sanitizeTextConfig(raw: unknown): TextStyleConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const content = String(obj.content ?? '').slice(0, 4000);
  if (!content.trim()) return null;

  const fontSize = Math.max(12, Math.min(120, Math.round(Number(obj.fontSize) || 32)));
  const fontFamily = VALID_FONT_FAMILIES.has(String(obj.fontFamily))
    ? (String(obj.fontFamily) as TextStyleConfig['fontFamily'])
    : 'display';
  const fontWeight = VALID_FONT_WEIGHTS.has(String(obj.fontWeight))
    ? (String(obj.fontWeight) as TextStyleConfig['fontWeight'])
    : 'bold';
  const fontStyle = VALID_FONT_STYLES.has(String(obj.fontStyle))
    ? (String(obj.fontStyle) as TextStyleConfig['fontStyle'])
    : 'normal';
  const textAlign = VALID_TEXT_ALIGNS.has(String(obj.textAlign))
    ? (String(obj.textAlign) as TextStyleConfig['textAlign'])
    : 'center';
  const scrollMode = VALID_SCROLL_MODES.has(String(obj.scrollMode))
    ? (String(obj.scrollMode) as TextStyleConfig['scrollMode'])
    : 'none';
  const scrollSpeed = Math.max(1, Math.min(10, Math.round(Number(obj.scrollSpeed) || 4)));

  return {
    content,
    fontSize,
    fontFamily,
    fontWeight,
    fontStyle,
    color: sanitizeHexColor(obj.color, '#FFFFFF'),
    backgroundColor: sanitizeHexColor(obj.backgroundColor, '#0F172A'),
    textAlign,
    scrollMode,
    scrollSpeed,
  };
}

export function sanitizeUploadContentType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.ogv')) return 'video/ogg';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  return 'application/octet-stream';
}
