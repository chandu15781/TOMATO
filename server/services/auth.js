import { createHmac, timingSafeEqual } from 'node:crypto';

export const ROLES = ['customer', 'restaurant', 'rider', 'admin'];

const DEFAULT_DEV_SECRET = 'tomato-local-dev-secret-change-me';

function getSecret() {
  return process.env.JWT_SECRET || DEFAULT_DEV_SECRET;
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function signHmac(data, secret) {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function signToken(payload, expiresInSeconds = 86400) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify({
    ...payload,
    iat: now,
    exp: now + expiresInSeconds
  }));
  const signature = signHmac(`${header}.${body}`, getSecret());
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token) {
  if (typeof token !== 'string') throw new Error('Missing token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const [headerB64, bodyB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlDecode(headerB64));
    payload = JSON.parse(base64UrlDecode(bodyB64));
  } catch {
    throw new Error('Malformed token encoding');
  }
  if (header?.alg !== 'HS256') throw new Error('Unsupported token algorithm');
  const expected = Buffer.from(signHmac(`${headerB64}.${bodyB64}`, getSecret()));
  const actual = Buffer.from(sigB64);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new Error('Invalid token signature');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload?.exp) || payload.exp <= now) {
    throw new Error('Token expired');
  }
  if (typeof payload?.sub !== 'string' || !payload.sub || !ROLES.includes(payload?.role)) {
    throw new Error('Invalid token claims');
  }
  return payload;
}
