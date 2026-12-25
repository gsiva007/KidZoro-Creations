import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export const SESSION_COOKIE_NAME = 'kz_sid';
export const SESSION_TTL_SECONDS = 2 * 60 * 60; // 2 hours
const SESSION_ID_RE = /^[a-f0-9]{64}$/;

export interface SessionRequest extends Request {
  kzSessionId?: string;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function buildSessionCookie(sessionId: string): string {
  return `${SESSION_COOKIE_NAME}=${sessionId}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function extractValidSessionId(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[SESSION_COOKIE_NAME];
  if (raw && SESSION_ID_RE.test(raw)) {
    return raw;
  }
  return null;
}

/**
 * Ensures every caller has an opaque, cryptographically random HttpOnly session ID.
 * Temporary AI provider credentials are strictly scoped to this backend session ID.
 */
export function ensureSessionCookie(req: SessionRequest, res: Response, next: NextFunction) {
  let sid = extractValidSessionId(req);
  if (!sid) {
    sid = crypto.randomBytes(32).toString('hex');
    res.append('Set-Cookie', buildSessionCookie(sid));
  }
  req.kzSessionId = sid;
  next();
}

/**
 * Verifies same-origin or explicit custom header on cookie-authenticated mutations
 * touching session-scoped temporary provider credentials.
 */
export function verifySessionMutationOrigin(req: Request, res: Response, next: NextFunction) {
  const requestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (requestedWith === 'KidZoro') {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // Fall through to rejection
    }
  }

  res.status(403).json({
    code: 'CSRF_CHECK_FAILED',
    error: 'Cross-origin credential modification blocked.',
  });
}
